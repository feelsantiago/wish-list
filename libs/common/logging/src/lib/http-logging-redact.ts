import { Injectable } from '@nestjs/common';
import type { Options } from 'pino-http';
import { match } from 'ts-pattern';
import { RedactionPolicy } from '@wish-list/common-utils';

/**
 * Censors every `RedactionPolicy` key (ADR-0051) at the top level, two levels
 * down (`req.headers.*`), and in failure metadata including rejected input.
 * Domain secrets are `Sensitive` and redact themselves at any depth; these
 * paths cover transport credentials and revealed values under known keys.
 */
@Injectable()
export class HttpLoggingRedact {
  private readonly scopes = [
    '',
    '*',
    '*.*',
    'failure.chain[*].metadata',
    'failure.chain[*].metadata.*',
  ];

  public options(): Required<Pick<Options, 'redact'>> {
    return {
      redact: { paths: this.paths(), censor: RedactionPolicy.censor },
    };
  }

  private paths(): string[] {
    return this.scopes.flatMap((scope) =>
      RedactionPolicy.keys.map((key) => this.path(scope, key)),
    );
  }

  /** `scope.key`, or `scope["key"]` when the key isn't an identifier. */
  private path(scope: string, key: string): string {
    return match({ identifier: /^[A-Za-z_$][\w$]*$/.test(key), scope })
      .with({ identifier: false }, () => `${scope}["${key}"]`)
      .with({ scope: '' }, () => key)
      .otherwise(() => `${scope}.${key}`);
  }
}
