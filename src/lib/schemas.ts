import { z } from 'zod';

import { isValidCpf } from './cpf.js';

export const checkoutSchema = z.object({
  name: z
    .string()
    .trim()
    .min(3, 'Informe seu nome completo')
    .max(120, 'Nome muito longo'),
  email: z.email('Informe um e-mail válido'),
  cpf: z.string().refine(isValidCpf, { message: 'CPF inválido' }),
  idempotency_key: z.uuid('Recarregue a página e tente de novo'),
});

export type CheckoutInput = z.infer<typeof checkoutSchema>;
