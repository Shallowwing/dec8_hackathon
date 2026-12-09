import { describe, expect, it } from 'vitest';
import { parseRange } from '../src/server/net/http';

// Range requests let browsers seek in the guide's videos (Safari won't play without them).
describe('static file ranges', () => {
  it('serves the whole file without a range', () => {
    expect(parseRange(undefined, 1000)).toBeNull();
  });
  it('reads a closed range', () => {
    expect(parseRange('bytes=0-1', 1000)).toEqual({ start: 0, end: 1 });
  });
  it('reads an open range to the end', () => {
    expect(parseRange('bytes=500-', 1000)).toEqual({ start: 500, end: 999 });
  });
  it('reads a suffix range', () => {
    expect(parseRange('bytes=-100', 1000)).toEqual({ start: 900, end: 999 });
    expect(parseRange('bytes=-5000', 1000)).toEqual({ start: 0, end: 999 });
  });
  it('clamps an end past the file', () => {
    expect(parseRange('bytes=10-99999', 1000)).toEqual({ start: 10, end: 999 });
  });
  it('refuses a range past the end', () => {
    expect(parseRange('bytes=1000-', 1000)).toBe('bad');
    expect(parseRange('bytes=50-10', 1000)).toBe('bad');
  });
  it('ignores ranges it does not support and sends the whole file', () => {
    expect(parseRange('bytes=0-1,5-6', 1000)).toBeNull();
    expect(parseRange('items=0-1', 1000)).toBeNull();
    expect(parseRange('bytes=-', 1000)).toBeNull();
  });
});
