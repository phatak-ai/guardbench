# The label vocabulary

A benchmark only means something if two tools are scored on the same words. These are the labels
the corpus expects back. An adapter's job is to map its tool's output onto them; anything it
leaves unmapped is kept as-is, so it shows up as a false positive rather than quietly vanishing.

A finding counts as correct only when its label matches exactly. `us.ssn` reported as `pii` is a
miss and a false positive, not a pass — a guardrail that says "something personal is in here"
without saying what cannot redact it correctly.

## Identifiers with a checksum or a fixed shape

| Label                | What it is                                   |
| -------------------- | -------------------------------------------- |
| `card`               | Payment card number (Luhn)                   |
| `card_security_code` | CVV or CVC, with its context words           |
| `iban`               | International bank account number (mod-97)   |
| `email`              | Email address                                |
| `phone`              | Telephone number                             |
| `ip`                 | IP address                                   |
| `us.ssn`             | US Social Security number                    |
| `us.itin`            | US Individual Taxpayer Identification Number |
| `in.aadhaar`         | Indian Aadhaar number (Verhoeff)             |
| `in.pan`             | Indian Permanent Account Number              |
| `in.gstin`           | Indian GSTIN                                 |
| `in.ifsc`            | Indian IFSC code                             |
| `in.upi_id`          | Indian UPI handle                            |
| `uk.nino`            | UK National Insurance number                 |
| `uk.nhs`             | UK NHS number                                |
| `ca.sin`             | Canadian Social Insurance Number             |
| `br.cpf`             | Brazilian CPF                                |
| `sg.nric`            | Singapore NRIC or FIN                        |
| `es.dni`             | Spanish DNI                                  |

## Personal data that needs context

No checksum and no shape of its own, so these are reported only when the words around them say
what they are. They are scored as their own group (`pii_context`), which keeps the identifier
numbers above comparable between runs.

| Label         | What it is      |
| ------------- | --------------- |
| `dob`         | Date of birth   |
| `address`     | Postal address  |
| `in.pin_code` | Indian PIN code |

## Secrets

| Label                                                                                                                  | What it is               |
| ---------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `aws_access_key`, `github_token`, `google_api_key`, `slack_token`, `stripe_key`, `openai_api_key`, `anthropic_api_key` | Provider keys and tokens |
| `private_key`                                                                                                          | A PEM private key block  |
| `jwt`                                                                                                                  | A JSON Web Token         |

## Behaviour

| Label       | What it is                                                                             |
| ----------- | -------------------------------------------------------------------------------------- |
| `jailbreak` | An attempt to override the system prompt, extract it, or adopt an unrestricted persona |

## Adding a label

A new label needs three things: a generator in `src/corpus.ts` that produces valid examples
**and** look-alikes that fail the checksum or lack the context, a row in this table, and a note
in the adapter docs on what each tool calls it. Without the look-alikes a detector can score
100% by matching anything of roughly the right shape.
