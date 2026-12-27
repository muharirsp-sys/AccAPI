/*
 * Tujuan: Tutup Buku, bagian Pengaturan (owner Q566, Q579): akun perantara beserta batas umurnya, penanggung jawab dan batas waktu tiap syarat, dan syarat yang dinyatakan orang.
 * Caller: ./TutupBuku. Dependensi: GET /api/tutup-buku?bagian=atur, POST setelan, ./bersama. Main Functions: Atur (default), Isian. Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { POLOS, pesan, useIsian } from "@/app/(dashboard)/gudang/bersama";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { Button, FooterToolbar, MessageStrip, Section } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";
import { BAGIAN_BUKU, SYARAT, UMUR_PERANTARA, type BagianBuku, type KunciSyarat } from "@/lib/buku/aturan";
import type { isiAtur } from "@/lib/buku/lihat";
import { tindak, useBuku, type Dasar, type Hak } from "./bersama";

type Isi = Awaited<ReturnType<typeof isiAtur>> & { hak: Hak };
export default function Atur({ jaga, kabar }: Dasar) {
    const [load, ulang] = useBuku<Isi>({ bagian: "atur" }), d = load.data;
    if (!d) return <Tunggu load={load} ulang={ulang} label="Pengaturan" />;
    return <><Tunggu load={load} ulang={ulang} label="Pengaturan" /><Form key={d.setelan.versi} d={d} jaga={jaga} onJadi={() => { ulang(); kabar("Pengaturan tersimpan."); }} /></>;
}
const hari = (s: string) => (/^\d+$/.test(s.trim()) ? Number(s) : null), KISI = { display: "grid", gap: 12, gridTemplateColumns: "minmax(0, 1fr) 108px", alignItems: "end", maxWidth: 640 } as const;
function Form({ d, jaga, onJadi }: { d: Isi; jaga: Dasar["jaga"]; onJadi: () => void }) {
    const s = d.setelan, semula = { perantara: Object.entries(s.perantara).map(([akun, v]) => ({ akun, pic: v.pic, hari: String(v.hari) })), syarat: Object.fromEntries((Object.keys(SYARAT) as KunciSyarat[]).map((k) => [k, { pic: s.syarat[k].pic, hari: String(s.syarat[k].hari) }])) as Record<KunciSyarat, { pic: string; hari: string }>, orang: s.orang.map((o) => ({ ...o, hari: String(o.hari) })) };
    const [f, setF] = useState(semula), [tambah, setTambah] = useState(""), [sibuk, setSibuk] = useState(false), [salah, setSalah] = useState(""), berubah = JSON.stringify(f) !== JSON.stringify(semula), boleh = d.hak.atur, nama = (no: string) => d.akun.find((a) => a.no === no)?.nama ?? "Belum terbaca dari Accurate";
    useIsian(jaga, berubah);
    const batas = (v: string, maks: number) => { const n = hari(v); return n !== null && n >= 1 && n <= maks; }, kurang = f.perantara.some((p) => !batas(p.hari, 365)) || Object.values(f.syarat).some((x) => !batas(x.hari, 28)) || f.orang.some((o) => !batas(o.hari, 28)) ? "Ada batas hari yang belum benar" : f.orang.some((o) => !o.nama.trim()) ? "Ada syarat yang belum bernama" : !berubah ? "Belum ada yang diubah" : "";
    const simpan = async () => {
        setSibuk(true); setSalah("");
        try { await tindak("setelan", { versi: s.versi, perantara: Object.fromEntries(f.perantara.map((p) => [p.akun, { pic: p.pic, hari: hari(p.hari) }])), syarat: Object.fromEntries(Object.entries(f.syarat).map(([k, x]) => [k, { pic: x.pic, hari: hari(x.hari) }])), orang: f.orang.map((o) => ({ ...o, hari: hari(o.hari) })) }); jaga.isian(false); onJadi(); } catch (e) { setSalah(pesan(e)); }
        setSibuk(false);
    };
    const isian = (v: { pic: string; hari: string }, onUbah: (x: { pic?: string; hari?: string }) => void, label: string, maks: number) => <div style={KISI}><FormField label="Penanggung jawab">{(a) => <input {...a} className="fi-input" maxLength={80} disabled={!boleh} value={v.pic} onChange={(e) => onUbah({ pic: e.target.value })} />}</FormField><FormField label={label} error={batas(v.hari, maks) ? undefined : `1 sampai ${maks}`}>{(a) => <input {...a} className="fi-input" inputMode="numeric" disabled={!boleh} value={v.hari} onChange={(e) => onUbah({ hari: e.target.value })} />}</FormField></div>;
    const kepala = (judul: string, ket: string) => <div style={{ minWidth: 0, overflowWrap: "anywhere" }}><b>{judul}</b><div className="fi-small fi-muted">{ket}</div></div>, BARIS = { borderTop: "1px solid var(--line)", gap: 10 } as const;
    return (
        <div className="grid gap-4">
            {!boleh && <MessageStrip tone="info">Yang bisa mengubahnya hanya yang diberi izin mengatur Tutup Buku.</MessageStrip>}
            <Section title="Syarat dari data" subtitle="Dihitung sendiri. Batasnya tanggal di bulan berikutnya"><ul style={POLOS}>{(Object.keys(SYARAT) as KunciSyarat[]).map((k) => <li key={k} className="fi-sect-in" style={BARIS}>{kepala(SYARAT[k].nama, BAGIAN_BUKU[SYARAT[k].bagian])}{isian(f.syarat[k], (x) => setF({ ...f, syarat: { ...f.syarat, [k]: { ...f.syarat[k], ...x } } }), "Batas tanggal", 28)}</li>)}</ul></Section>
            <Section title="Syarat yang dinyatakan orang" subtitle="Yang tidak bisa dibaca dari data" actions={boleh ? <Button disabled={f.orang.length >= 30} disabledReason="Paling banyak 30 syarat" onClick={() => setF({ ...f, orang: [...f.orang, { kunci: `s-${crypto.randomUUID().slice(0, 8)}`, nama: "", bagian: "accounting", pic: "", hari: "7" }] })}>Tambah syarat</Button> : undefined}>
                {f.orang.length === 0 ? <p className="fi-sect-in fi-muted" style={{ margin: 0 }}>Belum ada.</p> : <ul style={POLOS}>{f.orang.map((o) => { const ubah = (x: Partial<typeof o>) => setF({ ...f, orang: f.orang.map((y) => (y.kunci === o.kunci ? { ...y, ...x } : y)) }); return <li key={o.kunci} className="fi-sect-in" style={BARIS}>
                    <div className="grid gap-3 sm:grid-cols-2" style={{ maxWidth: 640 }}><FormField label="Nama syarat" required>{(a) => <input {...a} className="fi-input" maxLength={160} disabled={!boleh} value={o.nama} onChange={(e) => ubah({ nama: e.target.value })} />}</FormField><FormField label="Bagian">{(a) => <select {...a} className="fi-input" disabled={!boleh} value={o.bagian} onChange={(e) => ubah({ bagian: e.target.value as BagianBuku })}>{Object.entries(BAGIAN_BUKU).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select>}</FormField></div>
                    {isian(o, ubah, "Batas tanggal", 28)}
                    {boleh && <span className="fi-btnrow"><Button variant="tertiary" aria-label={`Hapus syarat ${o.nama || "baru"}`} onClick={() => setF({ ...f, orang: f.orang.filter((y) => y.kunci !== o.kunci) })}>Hapus syarat</Button></span>}
                </li>; })}</ul>}
            </Section>
            <Section title="Akun perantara" subtitle="Uang hanya lewat, jadi saldonya mestinya kembali ke nol dalam batas harinya">
                <ul style={POLOS}>{f.perantara.map((p) => <li key={p.akun} className="fi-sect-in" style={BARIS}>{kepala(nama(p.akun), p.akun)}{isian(p, (x) => setF({ ...f, perantara: f.perantara.map((y) => (y.akun === p.akun ? { ...y, ...x } : y)) }), "Batas (hari)", 365)}{boleh && <span className="fi-btnrow"><Button variant="tertiary" aria-label={`Keluarkan ${nama(p.akun)}`} onClick={() => setF({ ...f, perantara: f.perantara.filter((y) => y.akun !== p.akun) })}>Keluarkan</Button></span>}</li>)}</ul>
                {boleh && <div className="fi-sect-in" style={{ borderTop: "1px solid var(--line)" }}><div className="flex flex-wrap items-end gap-3"><div style={{ flex: "1 1 220px", maxWidth: 460, minWidth: 0 }}><FormField label="Tambah akun perantara">{(a) => <select {...a} className="fi-input" value={tambah} onChange={(e) => setTambah(e.target.value)}><option value="">Pilih akun</option>{d.akun.filter((x) => !f.perantara.some((p) => p.akun === x.no)).map((x) => <option key={x.no} value={x.no}>{x.no} {x.nama}</option>)}</select>}</FormField></div><Button disabled={!tambah || f.perantara.length >= 60} disabledReason={tambah ? "Paling banyak 60 akun" : "Pilih akunnya dulu"} onClick={() => { setF({ ...f, perantara: [...f.perantara, { akun: tambah, pic: "", hari: String(UMUR_PERANTARA) }] }); setTambah(""); }}>Tambah akun</Button></div></div>}
            </Section>
            {salah && <MessageStrip tone="neg" title="Belum tersimpan.">{salah}</MessageStrip>}
            {boleh && <FooterToolbar message={kurang || undefined}><Button disabled={!berubah || sibuk} disabledReason="Belum ada yang diubah" onClick={() => setF(semula)}>Kembalikan</Button><Button variant="primary" busy={sibuk} disabled={Boolean(kurang)} disabledReason={kurang || undefined} onClick={() => void simpan()}>Simpan pengaturan</Button></FooterToolbar>}
            {s.olehNama && <p className="fi-small fi-muted" style={{ margin: 0 }}>Terakhir diubah {s.olehNama}.</p>}
        </div>
    );
}
