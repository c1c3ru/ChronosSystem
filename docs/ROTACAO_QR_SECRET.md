# Como trocar o QR_SECRET sem quebrar o sistema

O `QR_SECRET` tem dois usos:

1. Assina os QR codes (do quiosque e do painel do admin).
2. Protege a cadeia de registros de ponto: cada registro guarda um hash HMAC
   feito com essa chave (`lib/qr-security.ts`).

Trocar só o valor faria todos os registros antigos aparecerem como adulterados
na auditoria e invalidaria os QR codes que estão na tela dos quiosques. Por isso
a chave antiga fica guardada em `QR_SECRET_PREVIOUS`.

## Como funciona

- `QR_SECRET`: chave atual. Assina tudo o que é novo.
- `QR_SECRET_PREVIOUS`: lista JSON das chaves aposentadas, cada uma com a data
  em que deixou de ser usada:

  ```
  [{"secret":"<chave antiga>","retiredAt":"2026-12-22T03:30:00Z"}]
  ```

- **Registros de ponto:** uma chave antiga só confirma registros criados até a
  data `retiredAt` dela. Registros novos assinados com a chave antiga são
  recusados, então quem conhece a chave antiga não consegue forjar registros
  novos.
- **QR codes:** a chave antiga ainda é aceita por 1 hora depois de `retiredAt`
  (`QR_PREVIOUS_GRACE_MS`). O quiosque busca a semente nova a cada 10 minutos,
  sem precisar recarregar a página.

## Passo a passo no Vercel

1. Gere a chave nova (mínimo de 32 caracteres):

   ```
   openssl rand -base64 48
   ```

2. Copie o valor atual do `QR_SECRET` e crie a variável `QR_SECRET_PREVIOUS` em
   Production com:

   ```
   [{"secret":"<valor atual do QR_SECRET>","retiredAt":"<agora + 30 min, em UTC>"}]
   ```

   Os 30 minutos de folga cobrem os registros feitos enquanto o novo deploy
   ainda está subindo. Se já houver chaves na lista, acrescente a nova no
   início e **mantenha as antigas**: elas ainda conferem os registros da época
   delas.

3. Troque o `QR_SECRET` pelo valor novo.
4. Faça um redeploy da produção.
5. Confira: em até 10 minutos os quiosques passam a gerar QR com a chave nova, e
   a auditoria da cadeia de hash (`/api/admin/audit/verify-hash-chain`) não deve
   apontar violações novas.

Nunca apague uma entrada de `QR_SECRET_PREVIOUS` enquanto os registros assinados
com ela precisarem ser auditados.
