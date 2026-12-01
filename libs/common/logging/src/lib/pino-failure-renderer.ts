import { Inject, Injectable } from '@nestjs/common';
import { Failure, FailureChain } from '@wish-list/common-error';
import type {
  FailureRenderer,
  RendererConfig,
} from '@wish-list/common-error/renderers';
import { PinoLogger } from 'nestjs-pino';

export type RenderedFailure = {
  readonly failure: { readonly chain: FailureChain };
};

/**
 * Structured counterpart of `ConsoleRenderer` (ADR-0011, ADR-0035). Stacks default
 * on: a JSON log has no reader to overwhelm.
 */
@Injectable()
export class PinoFailureRenderer implements FailureRenderer {
  public constructor(@Inject(PinoLogger) private readonly logger: PinoLogger) {
    this.logger.setContext(PinoFailureRenderer.name);
  }

  public render(failure: Failure<string>, config?: RendererConfig): string {
    return JSON.stringify(this.serialize(failure, config));
  }

  public print(failure: Failure<string>, config?: RendererConfig): void {
    this.logger.error(this.serialize(failure, config), failure.message);
  }

  private serialize(
    failure: Failure<string>,
    config?: RendererConfig,
  ): RenderedFailure {
    const stacks = config?.stacks ?? true;
    return { failure: { chain: FailureChain.from(failure, { stacks }) } };
  }
}
