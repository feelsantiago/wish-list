import type { AttributeValue, Attributes } from '@opentelemetry/api';
import { Option } from '@wish-list/common-result';
import { RedactionPolicy } from '@wish-list/common-utils';
import { match, P } from 'ts-pattern';

/**
 * Turns arbitrary values into span attributes (ADR-0050, ADR-0051).
 *
 * Every value is serialized with a replacer that censors `RedactionPolicy`
 * keys at any depth; `Sensitive` values serialize as `[redacted]` on their
 * own. A primitive stays a primitive, anything else becomes its JSON string,
 * so a domain value records the fields its serialized form has. Strings are
 * cut at 1 KB: an attribute can't nest, and a whole aggregate on every span
 * would exhaust the attribute budget. Values with no JSON form (`undefined`,
 * functions) and `null` are left out.
 */
export namespace TraceAttributes {
  export const LIMIT = 1024;
  export const TRUNCATED = '…[truncated]';

  const secret = new Set(RedactionPolicy.keys);

  export function from(values: Readonly<Record<string, unknown>>): Attributes {
    return Object.fromEntries(
      Object.entries(values).flatMap(([key, value]) =>
        attribute(key, value)
          .map((recorded): [string, AttributeValue][] => [[key, recorded]])
          .unwrapOr([]),
      ),
    );
  }

  function attribute(key: string, value: unknown): Option<AttributeValue> {
    return match(isSecret(key))
      .with(true, () => Option.some<AttributeValue>(RedactionPolicy.censor))
      .with(false, () => normalize(value))
      .exhaustive();
  }

  /** A JSON round trip, so `toJSON` (Dates, `Sensitive`) and the replacer apply. */
  function normalize(value: unknown): Option<AttributeValue> {
    return stringify(value).andThen((json) =>
      match(JSON.parse(json) as unknown)
        .with(P.union(P.number, P.boolean), (primitive) =>
          Option.some<AttributeValue>(primitive),
        )
        .with(P.string, (text) => Option.some<AttributeValue>(cap(text)))
        .with(P.nullish, () => Option.none<AttributeValue>())
        .otherwise(() => Option.some<AttributeValue>(cap(json))),
    );
  }

  function stringify(value: unknown): Option<string> {
    return Option.from(
      JSON.stringify(value, (key: string, nested: unknown) =>
        match({ secret: isSecret(key), nested })
          .with({ secret: true }, () => RedactionPolicy.censor)
          .with({ nested: P.bigint }, ({ nested }) => nested.toString())
          .otherwise(() => nested),
      ) as string | undefined,
    );
  }

  function isSecret(key: string): boolean {
    return secret.has(key.toLowerCase());
  }

  function cap(text: string): string {
    return match(text.length > LIMIT)
      .with(true, () => text.slice(0, LIMIT) + TRUNCATED)
      .with(false, () => text)
      .exhaustive();
  }
}
