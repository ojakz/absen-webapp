path='admin.html'
s=open(path,'r',encoding='utf-8').read()
old = """  document.querySelectorAll('[data-section="locations"], [data-section="holidays"]').forEach(function(el){
    if(el.matches('.admin-section-btn')) el.classList.toggle('hidden', !isSuper);
    if(el.matches('.admin-section')) el.classList.toggle('hidden', !isSuper);
  });"""
new = """  document.querySelectorAll('[data-section="locations"], [data-section="holidays"]').forEach(function(el){
    if(el.matches('.admin-section-btn')) el.classList.toggle('hidden', !isSuper);
    if(el.matches('.admin-section') && !isSuper) el.classList.add('hidden');
  });"""
if old not in s:
    print('NOT FOUND')
else:
    open(path,'w',encoding='utf-8',newline='\n').write(s.replace(old,new))
    print('ok')
