-- Coluna sobrava: eventos só são gravados depois da assinatura validada,
-- então signature_ok seria sempre true. Auditoria de rejeitados, se um dia
-- for preciso, vai em tabela própria.
ALTER TABLE webhook_events DROP COLUMN signature_ok;
