import { connect } from 'node:net';

export type ScanResult = 'clean' | 'infected';

/** Virus scanning for uploads (PRD 10.3 #7). `clamd` is the free ClamAV daemon run as a sidecar. */
export interface VirusScanner {
  readonly key: 'clamd' | 'mock' | 'off';
  /** Throws when the scanner cannot be reached: callers fail closed. */
  scan(data: Buffer): Promise<ScanResult>;
}

/** The standard EICAR test string, so tests and drills can prove the pipeline rejects a "virus". */
export const EICAR = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';

export class MockScanner implements VirusScanner {
  readonly key = 'mock' as const;
  async scan(data: Buffer): Promise<ScanResult> {
    return data.includes(EICAR) ? 'infected' : 'clean';
  }
}

/** No scanning (development or explicitly accepted risk); files are recorded as unscanned. */
export class NoScanner implements VirusScanner {
  readonly key = 'off' as const;
  async scan(): Promise<ScanResult> {
    return 'clean';
  }
}

/** clamd INSTREAM over TCP: `zINSTREAM\0`, then <4-byte length><chunk>…, then a zero length; reply `stream: OK` or `stream: <name> FOUND`. */
export class ClamdScanner implements VirusScanner {
  readonly key = 'clamd' as const;
  constructor(private readonly host: string, private readonly port: number, private readonly timeoutMs = 30_000) {}

  scan(data: Buffer): Promise<ScanResult> {
    return new Promise((resolve, reject) => {
      const socket = connect({ host: this.host, port: this.port });
      const chunks: Buffer[] = [];
      socket.setTimeout(this.timeoutMs, () => socket.destroy(new Error('clamd timeout')));
      socket.on('error', reject);
      socket.on('data', (c) => chunks.push(c));
      socket.on('end', () => {
        const reply = Buffer.concat(chunks).toString('utf8').replace(/\0/g, '').trim();
        if (reply.endsWith('OK')) resolve('clean');
        else if (reply.endsWith('FOUND')) resolve('infected');
        else reject(new Error(`clamd: ${reply.slice(0, 100)}`));
      });
      socket.on('connect', () => {
        socket.write('zINSTREAM\0');
        for (let i = 0; i < data.length; i += 64 * 1024) {
          const part = data.subarray(i, i + 64 * 1024);
          const len = Buffer.alloc(4);
          len.writeUInt32BE(part.length);
          socket.write(len);
          socket.write(part);
        }
        socket.end(Buffer.alloc(4));
      });
    });
  }
}
