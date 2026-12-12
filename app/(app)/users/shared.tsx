// Phần dùng chung cho trang Tài khoản (server) và form tạo tài khoản (client).
export type PropOpt = { id: string; name: string; investor: string; active: boolean };

export function PropertyChecks({ props, idPrefix, checked = [] }: { props: PropOpt[]; idPrefix: string; checked?: string[] }) {
  return (
    <div className="check-grid">
      {props.map((p) => (
        <label key={p.id} className="check-item">
          <input type="checkbox" name="propertyIds" value={p.id} id={`${idPrefix}-p-${p.id}`} defaultChecked={checked.includes(p.id)} />
          <span className="listing-name"><b>{p.name}</b><span className="small muted">{p.investor}{p.active ? "" : " · Ngưng hoạt động"}</span></span>
        </label>
      ))}
    </div>
  );
}
