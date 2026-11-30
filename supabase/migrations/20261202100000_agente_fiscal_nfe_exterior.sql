-- Agente fiscal: NF-e de exportação e de importação (Omni Contabilidade, 30/11/2026; app/api/_lib/nfe/comex.ts). O
-- destinatário no exterior (comprador estrangeiro ou fornecedor da importação) não tem CPF nem CNPJ: vai no XML como
-- `idEstrangeiro`, que pode ser vazio. A coluna `destinatario_documento` passa a aceitar o texto vazio para essas notas;
-- as notas nacionais seguem com 11 ou 14 dígitos. Nenhum dado muda.
--
-- Sem esta migration, a NF-e com destinatário no exterior é recusada pelo banco no insert (a NFS-e de exportação não
-- depende dela: o tomador do exterior fica só no payload).

alter table nofiscal.fiscal_nfe drop constraint if exists fiscal_nfe_destinatario_documento_check;
alter table nofiscal.fiscal_nfe
  add constraint fiscal_nfe_destinatario_documento_check
  check (destinatario_documento ~ '^([0-9]{11}|[0-9]{14})?$');
