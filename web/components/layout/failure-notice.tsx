"use client";

/**
 * A client-side failure used to leave visitors on a dead screen with no way back.
 * Reloading is the action that clears it, because a crash after a new build ships
 * is usually a page still holding files that no longer exist.
 */
export function FailureNotice() {
  return (
    <section className="py-20">
      <h1 className="text-2xl font-semibold leading-8 tracking-tight text-ink">
        Something broke here
      </h1>
      <p className="mt-2 text-sm text-muted">Reload to get back in.</p>
      <div className="mt-6 flex flex-wrap items-center gap-4">
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="inline-flex min-h-11 items-center rounded bg-ink px-4 text-sm font-medium text-page"
        >
          Reload the page
        </button>
        <a href="/" className="text-sm text-yes hover:underline">
          Back to the board
        </a>
      </div>
    </section>
  );
}
