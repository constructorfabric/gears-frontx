import { describe, expect, it } from 'vitest';
import {
  EvaluationLoadError,
  HttpStatusLoadError,
  InvalidResponseLoadError,
  LoadTimeoutError,
  ManifestDataLoadError,
  ManifestProvisionLoadError,
  MfeLoadError,
  NetworkLoadError,
  StylesheetLoadError,
} from '../index';

const cause = new Error('underlying');

const PLAIN = [
  ['ManifestDataLoadError', ManifestDataLoadError],
  ['ManifestProvisionLoadError', ManifestProvisionLoadError],
  ['EvaluationLoadError', EvaluationLoadError],
] as const;

describe('typed load errors', () => {
  it.each(PLAIN)('%s keeps the (message, entryTypeId, cause) contract', (name, Ctor) => {
    const error = new Ctor('boom', 'entry.v1', cause);
    expect(error).toBeInstanceOf(MfeLoadError);
    expect(error).toBeInstanceOf(Ctor);
    expect(error.name).toBe(name);
    expect(error.entryTypeId).toBe('entry.v1');
    expect(error.cause).toBe(cause);
    expect(error.message).toContain('boom');
    expect(error.message).toContain('entry.v1');
  });

  it('HttpStatusLoadError carries url and status', () => {
    const error = new HttpStatusLoadError('HTTP 503', 'e', cause, 'https://x/a.js', 503);
    expect(error).toBeInstanceOf(MfeLoadError);
    expect(error.name).toBe('HttpStatusLoadError');
    expect([error.url, error.status, error.cause]).toEqual(['https://x/a.js', 503, cause]);
  });

  it('NetworkLoadError carries url', () => {
    const error = new NetworkLoadError('down', 'e', cause, 'https://x/a.js');
    expect(error).toBeInstanceOf(MfeLoadError);
    expect(error.name).toBe('NetworkLoadError');
    expect([error.url, error.cause]).toEqual(['https://x/a.js', cause]);
  });

  it('LoadTimeoutError carries budgetMs', () => {
    const error = new LoadTimeoutError('slow', 'e', undefined, 50);
    expect(error).toBeInstanceOf(MfeLoadError);
    expect(error.name).toBe('LoadTimeoutError');
    expect(error.budgetMs).toBe(50);
    expect(error.cause).toBeUndefined();
  });

  it('InvalidResponseLoadError carries url', () => {
    const error = new InvalidResponseLoadError('html', 'e', undefined, 'https://x/a.js');
    expect(error).toBeInstanceOf(MfeLoadError);
    expect(error.name).toBe('InvalidResponseLoadError');
    expect(error.url).toBe('https://x/a.js');
  });

  it('StylesheetLoadError carries the stylesheet urls', () => {
    const error = new StylesheetLoadError('css', 'e', cause, ['https://x/a.css', 'https://x/b.css']);
    expect(error).toBeInstanceOf(MfeLoadError);
    expect(error.name).toBe('StylesheetLoadError');
    expect([error.urls, error.cause]).toEqual([['https://x/a.css', 'https://x/b.css'], cause]);
  });

  it('carries no retryable brand', () => {
    const brand = Symbol.for('@gears-frontx/mfes:retryable-load-error:1');
    for (const error of [
      new HttpStatusLoadError('m', 'e', undefined, 'u', 500),
      new NetworkLoadError('m', 'e', undefined, 'u'),
      new LoadTimeoutError('m', 'e', undefined, 1),
    ]) {
      expect(Reflect.get(error, brand)).toBeUndefined();
    }
  });
});
