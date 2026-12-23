import { createServer, type Server } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ClamdScanner, EICAR, MockScanner } from './scanner';

/** A fake clamd that decodes INSTREAM chunks and answers like the real daemon. */
let server: Server;
let port = 0;
let lastCommand = '';
beforeAll(async () => {
  server = createServer((sock) => {
    let buf = Buffer.alloc(0);
    sock.on('data', (c) => {
      buf = Buffer.concat([buf, c]);
      const nul = buf.indexOf(0);
      if (nul < 0) return;
      lastCommand = buf.subarray(0, nul).toString();
      let off = nul + 1;
      const parts: Buffer[] = [];
      while (off + 4 <= buf.length) {
        const len = buf.readUInt32BE(off);
        if (len === 0) {
          const body = Buffer.concat(parts);
          sock.end(body.includes(EICAR) ? 'stream: Eicar-Test-Signature FOUND\0' : 'stream: OK\0');
          return;
        }
        if (off + 4 + len > buf.length) return;
        parts.push(buf.subarray(off + 4, off + 4 + len));
        off += 4 + len;
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  port = (server.address() as { port: number }).port;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

describe('PRD 10.3 #7 upload virus scanning', () => {
  it('speaks clamd INSTREAM and reads OK / FOUND, across several chunks', async () => {
    const clam = new ClamdScanner('127.0.0.1', port);
    expect(await clam.scan(Buffer.alloc(200 * 1024, 1))).toBe('clean');
    expect(lastCommand).toBe('zINSTREAM');
    expect(await clam.scan(Buffer.concat([Buffer.alloc(100 * 1024), Buffer.from(EICAR)]))).toBe('infected');
  });

  it('fails when the daemon is unreachable, so callers can refuse the upload', async () => {
    await expect(new ClamdScanner('127.0.0.1', 1, 2000).scan(Buffer.from('x'))).rejects.toThrow();
  });

  it('mock flags only the EICAR test string', async () => {
    expect(await new MockScanner().scan(Buffer.from(EICAR))).toBe('infected');
    expect(await new MockScanner().scan(Buffer.from('%PDF-1.4'))).toBe('clean');
  });
});
