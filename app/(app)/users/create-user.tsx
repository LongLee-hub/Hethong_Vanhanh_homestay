"use client";
// Tạo tài khoản: chọn vai trò (quyền đăng nhập và vị trí công việc cùng lúc), form hiện thêm phần gắn cơ sở (nhân viên) hoặc chủ đầu tư (NĐT).
import { useState } from "react";
import { KIND_ORDER, KINDS, STAFF_KINDS, type AccountKind } from "@/lib/auth/kinds";
import { ActionForm } from "@/components/ActionForm";
import { createUserAction } from "./actions";
import { PropertyChecks, type PropOpt } from "./shared";

export function CreateUser({ props, freeInvestors }: { props: PropOpt[]; freeInvestors: { id: string; name: string }[] }) {
  const [kind, setKind] = useState<AccountKind>("CLEANER");
  const staff = STAFF_KINDS.includes(kind);
  return (
    <ActionForm action={createUserAction} submit="Tạo tài khoản" okText="Đã tạo tài khoản">
      <fieldset className="field full" style={{ border: 0, padding: 0, margin: 0 }}>
        <span>Vai trò</span>
        <ul className="listing-list role-list" role="radiogroup" aria-label="Vai trò">
          {KIND_ORDER.map((k) => (
            <li key={k}>
              <label className="listing" aria-checked={kind === k}>
                <input type="radio" name="kind" value={k} checked={kind === k} onChange={() => setKind(k)} />
                <span className="listing-name"><b>{KINDS[k].label}</b><span className="small muted">{KINDS[k].desc}</span></span>
              </label>
            </li>
          ))}
        </ul>
      </fieldset>

      <label className="field full"><span>Họ tên</span><input type="text" name="name" id="u-name" required autoComplete="off" /></label>
      <label className="field"><span>Số điện thoại</span><input type="tel" name="phone" id="u-phone" placeholder="0912345678" autoComplete="off" /></label>
      <label className="field"><span>Email</span><input type="email" name="email" id="u-email" placeholder="ten@loci.vn" autoComplete="off" /></label>
      <label className="field"><span>Mật khẩu ban đầu</span><input type="text" name="password" id="u-password" required minLength={8} autoComplete="new-password" placeholder="Ít nhất 8 ký tự" /></label>
      <p className="hint" style={{ alignSelf: "end", margin: 0 }}>Đăng nhập bằng số điện thoại hoặc email. Gửi mật khẩu cho người dùng và nhắc họ giữ kín.</p>

      {staff && (
        <div className="field full">
          <span>Cơ sở được giao</span>
          {props.length ? <PropertyChecks props={props} idPrefix="new" /> : <p className="hint" style={{ margin: 0 }}>Chưa có cơ sở nào. Tạo cơ sở ở trang Cơ sở &amp; phòng trước.</p>}
        </div>
      )}
      {kind === "INVESTOR" && (
        <label className="field full"><span>Chủ đầu tư</span>
          <select name="investorId" id="u-investorId" defaultValue="">
            <option value="">Tạo chủ đầu tư mới theo họ tên</option>
            {freeInvestors.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
          </select>
          <span className="hint">NĐT chỉ xem số liệu các cơ sở thuộc chủ đầu tư này.</span>
        </label>
      )}
      {kind === "ADMIN" && <div className="banner full">Admin xem và sửa được toàn bộ hệ thống, kể cả tạo tài khoản khác.</div>}
    </ActionForm>
  );
}
