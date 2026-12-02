// The book tool: search Open Library and write a !book line.
import { escapeText } from '../src/index.js';

interface Doc {
  title: string;
  author_name?: string[];
  isbn?: string[];
  cover_edition_key?: string;
  cover_i?: number;
  first_publish_year?: number;
}

let onPick: ((token: string) => void) | null = null;
const dlg = () => document.getElementById('book-dialog') as HTMLDialogElement;

export function openBookDialog(pick: (token: string) => void) {
  onPick = pick;
  dlg().showModal();
  (document.getElementById('book-q') as HTMLInputElement).focus();
}

function token(title: string, author: string | undefined, target: string | undefined): string {
  const text = author ? `${title} by ${author}` : title;
  return `[${escapeText(text)}]${target ? `(${target})` : ''}!book`;
}

async function search() {
  const q = (document.getElementById('book-q') as HTMLInputElement).value.trim();
  const out = document.getElementById('book-results')!;
  if (!q) return;
  out.innerHTML = '<p class="muted">Searching…</p>';
  try {
    const res = await fetch(
      `https://openlibrary.org/search.json?q=${encodeURIComponent(q)}&limit=8&fields=title,author_name,isbn,cover_edition_key,cover_i,first_publish_year`,
    );
    const data = (await res.json()) as { docs: Doc[] };
    if (!data.docs.length) {
      out.innerHTML = '<p class="muted">Nothing found.</p>';
      return;
    }
    out.innerHTML = '';
    for (const d of data.docs) {
      const target = d.cover_edition_key ? `olid:${d.cover_edition_key}` : d.isbn?.[0] ? `isbn:${d.isbn[0]}` : undefined;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'book';
      const cover = d.cover_i ? `<img src="https://covers.openlibrary.org/b/id/${d.cover_i}-S.jpg" alt="">` : '<span class="nocover"></span>';
      b.innerHTML = `${cover}<span><b></b><small></small></span>`;
      b.querySelector('b')!.textContent = d.title;
      b.querySelector('small')!.textContent = [d.author_name?.[0], d.first_publish_year].filter(Boolean).join(' · ');
      b.onclick = () => {
        onPick?.(token(d.title, d.author_name?.[0], target));
        dlg().close();
      };
      out.appendChild(b);
    }
  } catch {
    out.innerHTML = '<p class="muted">Open Library could not be reached. Write the book by hand below.</p>';
  }
}

document.getElementById('book-go')!.addEventListener('click', (e) => {
  e.preventDefault();
  void search();
});
document.getElementById('book-q')!.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    void search();
  }
});
document.getElementById('book-manual')!.addEventListener('click', (e) => {
  e.preventDefault();
  const t = (document.getElementById('book-title') as HTMLInputElement).value.trim();
  const isbn = (document.getElementById('book-isbn') as HTMLInputElement).value.replace(/[^\dXx]/g, '');
  if (!t) return;
  const [title, author] = t.split(/\s+by\s+/i);
  onPick?.(token(title, author, isbn ? `isbn:${isbn}` : undefined));
  dlg().close();
});
