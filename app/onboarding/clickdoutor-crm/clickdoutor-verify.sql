-- Validação sem senha: simula a sessão CLIENT da conta de teste pelo RLS real, com rollback. Não grava nada.
begin;
select set_config('request.jwt.claims', '{"sub":"ca79e31d-e1ba-4031-a9e9-fb2af696513e","role":"authenticated","email":"clickdoutor@teste.com.br","app_metadata":{"role":"CLIENT","provider":"email"}}', true);
set local role authenticated;
select jsonb_build_object(
  'projetos_visiveis', (select jsonb_agg(name order by name) from public.projects),
  'roadmaps_visiveis', (select count(*) from public.roadmaps),
  'tarefas_visiveis', (select count(*) from public.kanban_items),
  'shell', (select to_jsonb(s) from public.get_client_project_shell('bba28777-9499-4f2b-8035-dda70fe52ba0') s),
  'marca', public.get_client_project_branding('bba28777-9499-4f2b-8035-dda70fe52ba0'),
  'le_prototipo', public.can_read_project('bba28777-9499-4f2b-8035-dda70fe52ba0', 'prototipo'),
  'le_etapas', public.can_read_project('bba28777-9499-4f2b-8035-dda70fe52ba0', 'etapas'),
  'le_editor', public.can_read_project('bba28777-9499-4f2b-8035-dda70fe52ba0', 'editor'),
  'shell_venexia', (select count(*) from public.get_client_project_shell('9c53893e-3dd1-491e-91b5-17dacd45804e'))
) as sessao_cliente;
rollback;
