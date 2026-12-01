import 'reflect-metadata';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  type CanActivate,
  Controller,
  type ExecutionContext,
  Get,
  type INestApplication,
  Injectable,
  type OnModuleInit,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { Result } from '@wish-list/common-result';
import { TraceTesting } from './trace-testing.js';
import { Traced } from './traced.js';
import { Untraced } from './untraced.js';

const ROLE = 'role';

describe('@Traced()', () => {
  const tracing = TraceTesting.start();
  afterEach(() => tracing.reset());
  afterAll(() => tracing.stop());

  describe('on a method', () => {
    class ItemService {
      public readonly prefix = 'item';

      @Traced()
      public find(id: string, limit: number): Result<string, never> {
        return Result.ok(`${this.prefix}:${id}:${limit}`);
      }

      @Traced({
        name: 'item.create',
        params: ['user', 'url'],
        result: true,
        attributes: { 'app.feature': 'item' },
      })
      public create(user: { id: string; token: string }, url: string): string {
        return `${user.id}@${url}`;
      }

      @Traced({ params: ['id'] })
      public loud(id: string, _unlabelled: string): string {
        return id;
      }

      @Traced()
      public quiet(secretish: string): string {
        return secretish;
      }
    }

    const service = new ItemService();

    it('names the span ClassName.methodName and keeps `this`', () => {
      expect(service.find('i1', 3).unwrapOr('')).toBe('item:i1:3');
      const [span] = tracing.spans();
      expect(span?.name).toBe('ItemService.find');
    });

    it('records nothing beyond the function name by default', () => {
      service.quiet('x');
      expect(tracing.spans()[0]?.attributes).toEqual({
        'code.function.name': 'ItemService.quiet',
      });
    });

    it('records labelled arguments only', () => {
      service.loud('i1', 'not recorded');
      expect(tracing.spans()[0]?.attributes).toEqual({
        'app.params.id': 'i1',
        'code.function.name': 'ItemService.loud',
      });
    });

    it('applies name, labels, fixed attributes and result recording, redacted', () => {
      service.create({ id: 'u1', token: 't' }, 'https://shop.test');
      const [span] = tracing.spans();
      expect(span?.name).toBe('item.create');
      expect(span?.attributes).toEqual({
        'app.feature': 'item',
        'app.params.user': '{"id":"u1","token":"[redacted]"}',
        'app.params.url': 'https://shop.test',
        'code.function.name': 'ItemService.create',
        'app.result': 'u1@https://shop.test',
      });
    });

    it('keeps the original name, length and metadata', () => {
      class Annotated {
        @SetMetadata(ROLE, 'admin')
        @Traced()
        public below(_a: string, _b: string): void {
          return;
        }

        @Traced()
        @SetMetadata(ROLE, 'admin')
        public above(_a: string): void {
          return;
        }
      }
      const proto = Annotated.prototype;
      expect(proto.below.name).toBe('below');
      expect(proto.below.length).toBe(2);
      expect(proto.above.length).toBe(1);
      expect(Reflect.getMetadata(ROLE, proto.below)).toBe('admin');
      expect(Reflect.getMetadata(ROLE, proto.above)).toBe('admin');
    });
  });

  describe('on a class', () => {
    @Traced()
    class WishlistService implements OnModuleInit {
      public initialised = false;

      public onModuleInit(): void {
        this.initialised = true;
      }

      public get size(): number {
        return 1;
      }

      public list(): string[] {
        return this.inner();
      }

      @Traced({ name: 'wishlist.publish' })
      public publish(): void {
        return;
      }

      public inner(): string[] {
        return ['w1'];
      }

      public summary(): string {
        return this.helper().join(',');
      }

      @Untraced()
      private helper(): string[] {
        return ['w1', 'w2'];
      }
    }

    const service = new WishlistService();

    it('wraps every plain method, nesting the spans they call', () => {
      service.list();
      const [inner, list] = tracing.spans();
      expect(list?.name).toBe('WishlistService.list');
      expect(inner?.name).toBe('WishlistService.inner');
      expect(inner?.parentSpanContext?.spanId).toBe(list?.spanContext().spanId);
    });

    it('skips lifecycle hooks and getters', () => {
      service.onModuleInit();
      expect(service.size).toBe(1);
      expect(tracing.spans()).toEqual([]);
    });

    it('leaves @Untraced() methods alone, still callable through `this`', () => {
      expect(service.summary()).toBe('w1,w2');
      expect(tracing.spans().map((s) => s.name)).toEqual([
        'WishlistService.summary',
      ]);
    });

    it('lets a method-level @Traced() replace the class-level one, without stacking', () => {
      service.publish();
      expect(tracing.spans().map((s) => s.name)).toEqual(['wishlist.publish']);
    });
  });

  describe('on a Nest controller', () => {
    @Injectable()
    class RoleGuard implements CanActivate {
      public constructor(private readonly reflector: Reflector) {}

      public canActivate(context: ExecutionContext): boolean {
        return (
          this.reflector.get<string>(ROLE, context.getHandler()) === 'admin'
        );
      }
    }

    @Traced()
    @Controller('items')
    @UseGuards(RoleGuard)
    class ItemsController {
      @Get('below')
      @SetMetadata(ROLE, 'admin')
      @Traced()
      public below(): { ok: true } {
        return { ok: true };
      }

      @Traced()
      @Get('above')
      @SetMetadata(ROLE, 'admin')
      public above(): { ok: true } {
        return { ok: true };
      }

      @Get('class-level')
      @SetMetadata(ROLE, 'admin')
      public classLevel(): { ok: true } {
        return { ok: true };
      }

      @Get('forbidden')
      public forbidden(): { ok: true } {
        return { ok: true };
      }
    }

    let app: INestApplication;
    let base: string;

    beforeAll(async () => {
      const moduleRef = await Test.createTestingModule({
        controllers: [ItemsController],
        providers: [RoleGuard],
      }).compile();
      app = moduleRef.createNestApplication({ logger: false });
      await app.listen(0);
      base = await app.getUrl();
    });

    afterAll(() => app.close());

    it.each([
      ['below', 'ItemsController.below'],
      ['above', 'ItemsController.above'],
      ['class-level', 'ItemsController.classLevel'],
    ])(
      'keeps the route and guard metadata with @Traced() %s',
      async (path, span) => {
        const res = await fetch(`${base}/items/${path}`);
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ ok: true });
        expect(tracing.spans().map((s) => s.name)).toEqual([span]);
      },
    );

    it('still lets the guard refuse a route without the metadata', async () => {
      const res = await fetch(`${base}/items/forbidden`);
      expect(res.status).toBe(403);
    });
  });
});
