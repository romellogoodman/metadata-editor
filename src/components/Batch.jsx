// The list of files opened together, each with what it carries and what
// became of it.
export default function Batch({ items }) {
  return (
    <div className="batch">
      <table className="batch__table">
        <thead>
          <tr>
            <th scope="col">File</th>
            <th scope="col">Kind</th>
            <th scope="col">Carries</th>
            <th scope="col">What happens</th>
          </tr>
        </thead>
        <tbody>
          {items.map((it) => (
            <tr
              key={it.path}
              className={it.skip || it.warn ? "batch__row--warn" : undefined}
            >
              <td className="batch__path">{it.path}</td>
              <td>{it.kind}</td>
              <td>
                {it.kind && it.carries}
                {it.gives.length > 0 && (
                  <span className="batch__gives">{it.gives.join(", ")}</span>
                )}
              </td>
              <td>
                {it.skip ? `Left out. ${it.skip}` : (it.result ?? "Ready")}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
