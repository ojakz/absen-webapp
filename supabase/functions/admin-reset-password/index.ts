import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const PROD_ORIGIN = "https://tes-presensi-pdam.pages.dev";

function allowedOrigin(origin: string | null): string | null {
  if (!origin) return null;
  if (origin === PROD_ORIGIN) return origin;
  if (/^http:\/\/localhost(:\d+)?$/.test(origin)) return origin;
  return null;
}

function corsHeaders(origin: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    Vary: "Origin",
  };
  const ok = allowedOrigin(origin);
  if (ok) headers["Access-Control-Allow-Origin"] = ok;
  return headers;
}

function json(body: unknown, status = 200, origin: string | null = null): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(origin), "Content-Type": "application/json" },
  });
}

function randomChar(chars: string): string {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return chars[buf[0] % chars.length];
}

function shuffle(chars: string[]): string[] {
  for (let i = chars.length - 1; i > 0; i--) {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    const j = buf[0] % (i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }
  return chars;
}

// 10 karakter, huruf + angka, tanpa karakter ambigu (0/O, 1/l/I).
function makeTempPassword(): string {
  const letters = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz";
  const digits = "23456789";
  const all = letters + digits;
  const chars = [randomChar(letters), randomChar(digits)];
  while (chars.length < 10) chars.push(randomChar(all));
  return shuffle(chars).join("");
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin");

  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders(origin) });
  }
  if (req.method !== "POST") {
    return json({ error: "Metode tidak diizinkan." }, 405, origin);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
  if (!supabaseUrl || !serviceRoleKey) {
    return json({ error: "Konfigurasi server tidak lengkap." }, 500, origin);
  }

  const authHeader = req.headers.get("Authorization") || "";
  const token = authHeader.replace(/^Bearer\s+/i, "").trim();
  if (!token) return json({ error: "Token login tidak ditemukan." }, 401, origin);

  let body: { email?: string } | null = null;
  try {
    body = await req.json();
  } catch (_e) {
    return json({ error: "Body harus JSON." }, 400, origin);
  }
  const email = String((body && body.email) || "").trim().toLowerCase();
  if (!email) return json({ error: "Email wajib diisi." }, 400, origin);

  const service = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // Klien dengan JWT pemanggil untuk memastikan siapa yang meminta reset.
  const caller = createClient(supabaseUrl, anonKey || serviceRoleKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: userErr } = await caller.auth.getUser(token);
  if (userErr || !userData || !userData.user) {
    return json({ error: "Sesi login tidak valid." }, 401, origin);
  }

  const { data: callerProfile, error: profileErr } = await service
    .from("profiles")
    .select("role")
    .eq("id", userData.user.id)
    .maybeSingle();
  if (profileErr) {
    return json({ error: "Gagal memeriksa role admin." }, 500, origin);
  }
  if (!callerProfile || callerProfile.role !== "admin") {
    return json({ error: "Hanya admin yang bisa reset password." }, 403, origin);
  }

  let targetId: string | null = null;
  for (let page = 1; page <= 20 && !targetId; page++) {
    const { data, error } = await service.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) {
      return json({ error: "Gagal mencari user: " + error.message }, 500, origin);
    }
    const users = (data && data.users) || [];
    const found = users.find((u) => String(u.email || "").toLowerCase() === email);
    if (found) targetId = found.id;
    if (users.length < 1000) break;
  }
  if (!targetId) {
    return json({ error: "User dengan email tersebut tidak ditemukan." }, 404, origin);
  }

  const tempPassword = makeTempPassword();
  const { error: updateUserErr } = await service.auth.admin.updateUserById(targetId, {
    password: tempPassword,
  });
  if (updateUserErr) {
    return json({ error: "Gagal mengganti password user: " + updateUserErr.message }, 500, origin);
  }

  const allowUpdate = await service
    .from("allowlist")
    .update({ must_change_password: true })
    .eq("email", email);
  const profileUpdate = await service
    .from("profiles")
    .update({ must_change_password: true })
    .eq("email", email);
  if (allowUpdate.error || profileUpdate.error) {
    const msg = (allowUpdate.error || profileUpdate.error)?.message || "Gagal menandai wajib ganti password.";
    return json({ error: msg }, 500, origin);
  }

  return json({ temp_password: tempPassword }, 200, origin);
});
