/**
 * Deklarasi tipe minimal untuk runtime built-in Bun (`Bun.SQL` & `bun:sqlite`)
 * agar `tsc --noEmit` lolos tanpa perlu memasang paket eksternal `@types/bun`.
 */
declare module "bun:sqlite" {
  export class Database {
    constructor(filename?: string, options?: { readonly?: boolean; create?: boolean; readwrite?: boolean });
    query(sql: string): { all(...params: unknown[]): unknown[]; iterate(...params: unknown[]): IterableIterator<unknown> };
    run(sql: string, ...params: unknown[]): unknown;
    close(): void;
  }
}

declare namespace Bun {
  interface SqlTransaction {
    unsafe(sql: string): Promise<unknown[]>;
  }
  class SQL {
    constructor(options: {
      url?: string;
      max?: number;
      connectionTimeout?: number;
      idleTimeout?: number;
    });
    begin<T>(mode: string, fn: (tx: SqlTransaction) => Promise<T>): Promise<T>;
    begin<T>(fn: (tx: SqlTransaction) => Promise<T>): Promise<T>;
    unsafe(sql: string): Promise<unknown[]>;
    /** `timeout: 0` memutus koneksi saat itu juga, tanpa menunggu query yang masih berjalan. */
    close(options?: { timeout?: number }): Promise<void>;
  }
}
