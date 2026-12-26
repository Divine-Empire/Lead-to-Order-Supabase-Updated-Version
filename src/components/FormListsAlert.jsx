// Shown in a form when its dropdown / client lists (utils/formLists.js) failed to load.
export default function FormListsAlert({ queries }) {
  const failed = queries.filter((q) => q.isError && !q.data);
  if (failed.length === 0) return null;
  return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-2 border-b border-destructive/30 bg-destructive/10 px-4 py-2 text-sm text-destructive">
      Some lists could not be loaded.
      <button type="button" onClick={() => failed.forEach((q) => q.refetch())} className="font-medium underline">
        Try again
      </button>
    </div>
  );
}
