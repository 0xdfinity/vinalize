import Link from "next/link";

export default function NotFound() {
  return (
    <section className="py-20">
      <h1 className="text-2xl font-semibold leading-8 tracking-tight text-ink">Nothing here</h1>
      <p className="mt-2 text-sm text-muted">That page is not on Vinalize.</p>
      <Link
        href="/"
        className="mt-6 inline-flex min-h-11 items-center rounded bg-ink px-4 text-sm font-medium text-page"
      >
        See the live board
      </Link>
    </section>
  );
}
