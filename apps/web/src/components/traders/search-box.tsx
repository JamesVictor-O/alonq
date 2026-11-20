/** Address, ENS name or claimed X handle. A plain GET form: it works before (and without) JavaScript. */
export function SearchBox({ defaultValue, invalid }: { defaultValue?: string; invalid?: boolean }) {
  return (
    <form action="/traders/go" method="get" role="search" className="w-full max-w-[560px]">
      <label htmlFor="trader-search" className="mb-2 block text-[13px] text-muted">
        Find a trader
      </label>
      <div className="flex gap-2">
        <input
          id="trader-search"
          name="q"
          defaultValue={defaultValue}
          autoComplete="off"
          spellCheck={false}
          placeholder="0x address, name.eth or @handle"
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? "trader-search-error" : undefined}
          className="h-12 min-w-0 flex-1 rounded-2xl border border-hairline bg-card px-5 text-[15px] text-forest outline-none placeholder:text-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-plum aria-[invalid]:border-persimmon"
        />
        <button type="submit" className="h-12 shrink-0 rounded-2xl bg-forest px-6 text-[15px] font-semibold text-volt">
          Go
        </button>
      </div>
      {invalid && (
        <p id="trader-search-error" className="m-0 mt-2 text-[14px] text-persimmon-ink">
          No trader found for &ldquo;{defaultValue}&rdquo;. Try a full 0x address, an ENS name or a claimed @handle.
        </p>
      )}
    </form>
  );
}
