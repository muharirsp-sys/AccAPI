// Kasus acuan SuPer AI (P1.3): pertanyaan nyata per peran harus sampai ke keahlian, menu, atau panduan yang benar TANPA AI; yang di luar izin ditolak tanpa membuka data.
import assert from "node:assert/strict";
import { test } from "node:test";
import kasus from "./acuan.json";
import { KEAHLIAN, bolehKeahlian, keahlianHalaman, pilihKeahlian } from "./aturan";
import { YAKIN, cariMenu, cariPanduan } from "./panduan";
import { allPermissionKeys } from "../rbac/registry";
import { canAccessPathWithKeys } from "../rbac";

const PERAN: Record<string, readonly string[]> = {
    Sales: ["form_kontrol.view", "form_kontrol.submit", "websales.view", "websales.create"], SPV: ["form_kontrol.view", "supervisor_review.view", "off_program_control.view", "off_program_control.create_batch"],
    Fakturist: ["order.view", "order.create", "sales_history.view", "kasus.order"], Klaim: ["off_program_control.view", "claim_workflow.view", "kasus.promo"], AdminPromo: ["summary.view", "summary.edit", "dana.lihat", "dana.catat"], Direksi: ["profil_principal.lihat", "profil_principal.angka", "dana.lihat", "kas.lihat", "manajemen.lihat"], Accounting: ["persetujuan_promo.accounting", "buku.lihat", "buku.catat", "periksa.lihat"],
    Finance: ["kas.lihat", "kas.catat", "finance.view", "finance.resolve_unknown", "sales_history.view", "kasus.finance", "periksa.tanggapi"], Incaso: ["pelunasan.kirim", "kasus.incaso"], Gudang: ["pusat_barang.lihat", "pusat_barang.gudang"], Admin: [...allPermissionKeys()],
};
type Kasus = { peran: string; tanya: string; halaman: string; harap: string; judul?: string; cari?: string | null };
test("kasus acuan: jumlah dan peran", () => {
    assert.ok(kasus.length >= 100, `${kasus.length} kasus`);
    for (const k of KEAHLIAN) assert.ok((kasus as Kasus[]).some((x) => x.harap === k.kode), `keahlian ${k.kode} belum punya kasus`);
});
for (const k of kasus as Kasus[]) test(`${k.peran}: ${k.tanya}`, () => {
    const izin = new Set(["dashboard.view", ...PERAN[k.peran]]), p = pilihKeahlian(k.tanya, k.halaman, izin);
    if (k.harap === "menu") {
        assert.equal(p.jenis, "menu");
        assert.equal(cariMenu((p as { cari: string }).cari, (h) => canAccessPathWithKeys(h, [...izin]))[0]?.href ?? null, k.cari);
    } else if (k.harap === "panduan") {
        assert.equal(p.jenis, "panduan");
        const [t] = cariPanduan(k.tanya);
        assert.equal(t?.artikel.judul, k.judul); assert.ok(t.nilai >= YAKIN, `nilai ${t.nilai}`);
    } else if (k.harap === "tidak_ada") {
        assert.equal(p.jenis, "panduan");
        const [t] = cariPanduan(k.tanya); assert.ok(!t || t.nilai < YAKIN, `menebak: ${t?.artikel.judul} ${t?.nilai}`);
    } else if (k.harap.startsWith("ditolak:")) assert.equal(p.jenis === "ditolak" ? p.kode : JSON.stringify(p), k.harap.slice(8));
    else assert.equal(p.jenis === "keahlian" ? p.kode : JSON.stringify(p), k.harap);
});
test("contoh pertanyaan di layar benar-benar dijawab keahliannya, untuk setiap peran yang berhak", () => {
    for (const k of KEAHLIAN) for (const [nama, keys] of Object.entries(PERAN)) {
        const izin = new Set(keys);
        if (bolehKeahlian(k, izin)) assert.deepEqual(pilihKeahlian(k.contoh, k.halaman[0], izin).jenis === "keahlian" && (pilihKeahlian(k.contoh, k.halaman[0], izin) as { kode: string }).kode, k.kode, `${nama}: ${k.contoh}`);
    }
    for (const keys of Object.values(PERAN)) for (const h of ["/", "/form-kontrol", "/antrean-faktur", "/tidak-dikenal"]) { const izin = new Set(keys); assert.ok(keahlianHalaman(h, izin).every((k) => bolehKeahlian(k, izin)) && keahlianHalaman(h, izin).length >= 1); }
});
test("izin keahlian memakai kunci yang memang terdaftar", () => { const ada = allPermissionKeys(); for (const k of KEAHLIAN) for (const i of k.izin) assert.ok(ada.has(i), i); });
