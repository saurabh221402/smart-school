import { PATH_METADATA } from '@nestjs/common/constants';
import { ModulesContainer } from '@nestjs/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ACCESS_KEY } from '../src/common/auth/access.decorators';
import { startApp, type TestApp } from './harness';

let t: TestApp;
beforeAll(async () => (t = await startApp()));
afterAll(async () => t.close());

/** PRD 10.3 #2: "Endpoints without a permission declaration fail CI". */
describe('every route declares its access', () => {
  it('has @Public, @UserScoped, @PlatformOnly or @RequirePermission', () => {
    const missing: string[] = [];
    let routes = 0;
    for (const mod of t.app.get(ModulesContainer).values()) {
      for (const wrapper of mod.controllers.values()) {
        const ctrl = wrapper.metatype as (new (...a: unknown[]) => unknown) | undefined;
        if (!ctrl) continue;
        const proto = ctrl.prototype as Record<string, unknown>;
        for (const name of Object.getOwnPropertyNames(proto)) {
          const handler = proto[name];
          if (name === 'constructor' || typeof handler !== 'function') continue;
          if (Reflect.getMetadata(PATH_METADATA, handler) === undefined) continue;
          routes++;
          const access = Reflect.getMetadata(ACCESS_KEY, handler) ?? Reflect.getMetadata(ACCESS_KEY, ctrl);
          if (!access) missing.push(`${ctrl.name}.${name}`);
        }
      }
    }
    expect(routes).toBeGreaterThan(20);
    expect(missing).toEqual([]);
  });
});
