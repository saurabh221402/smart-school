import type { BookInfo, BookLookup } from './types';

/** No lookup: the librarian types the details. */
export class NoBookLookup implements BookLookup {
  readonly key = 'off';
  async lookup(): Promise<BookInfo | null> {
    return null;
  }
}

/** Development and tests: a few fixed titles. */
export class MockBookLookup implements BookLookup {
  readonly key = 'mock';
  private readonly books: Record<string, BookInfo> = {
    '9788174504975': { title: 'Wings of Fire', authors: ['A. P. J. Abdul Kalam', 'Arun Tiwari'], publisher: 'Universities Press', year: 1999, pages: 180 },
    '9780143333623': { title: 'Malgudi Days', authors: ['R. K. Narayan'], publisher: 'Penguin', year: 2006, pages: 256 },
  };
  async lookup(isbn: string): Promise<BookInfo | null> {
    return this.books[isbn] ?? null;
  }
}

interface OpenLibraryData { title?: string; authors?: Array<{ name?: string }>; publishers?: Array<{ name?: string }>; publish_date?: string; number_of_pages?: number }

/** Open Library books API (free, no key). Failures and timeouts return null so the form stays usable. */
export class OpenLibraryLookup implements BookLookup {
  readonly key = 'openlibrary';
  constructor(private readonly fetchImpl: typeof fetch = fetch, private readonly timeoutMs = 5000) {}
  async lookup(isbn: string): Promise<BookInfo | null> {
    try {
      const res = await this.fetchImpl(`https://openlibrary.org/api/books?bibkeys=ISBN:${encodeURIComponent(isbn)}&format=json&jscmd=data`, { signal: AbortSignal.timeout(this.timeoutMs) });
      if (!res.ok) return null;
      const body = (await res.json()) as Record<string, OpenLibraryData>;
      const d = body[`ISBN:${isbn}`];
      if (!d?.title) return null;
      const year = d.publish_date?.match(/\d{4}/)?.[0];
      return {
        title: d.title,
        authors: (d.authors ?? []).map((a) => a.name ?? '').filter(Boolean),
        publisher: d.publishers?.[0]?.name ?? null,
        year: year ? Number(year) : null,
        pages: d.number_of_pages ?? null,
      };
    } catch {
      return null;
    }
  }
}
