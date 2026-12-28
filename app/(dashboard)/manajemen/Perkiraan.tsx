/*
 * Tujuan: Manajemen, bagian Perkiraan penjualan (owner Q324-Q332): perkiraan bulan ini dan bulan depan dengan kisarannya, dibanding target dan tahun lalu, seberapa tepat cara menghitungnya, dan koreksi yang disimpan di samping angka aslinya.
 * Caller: ./Manajemen. Dependensi: GET /api/manajemen?bagian=perkiraan, POST koreksi, ./bersama. Main Functions: Perkiraan (default), Bulan, FormKoreksi. Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian, Isian, POLOS } from "@/app/(dashboard)/gudang/bersama";
import { IsianRupiah } from "@/app/(dashboard)/kas-bank/bersama";
import { Tunggu, angkaIsian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Button, DaftarNilai, EmptyState, ListItem, ResponsiveTable, Section, StatusBadge } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";
import type { IsiPerkiraan, Ketepatan } from "@/lib/manajemen/lihat";
import { waktuWita } from "@/lib/tampil";
import type { Pengaruh as IsiPengaruh } from "@/lib/manajemen/rinci";
import { Pengaruh, PerkiraanRinci } from "./PerkiraanRinci";
import { TanyaAi, angka, bandingkan, bulanTeks, persen, tindak, useManajemen, useSamar, type Dasar, type Hak, type Tujuan } from "./bersama";

type Baris = IsiPerkiraan["rows"][number];
const pakai = (r: Baris) => r.koreksi?.nilai ?? r.nilai;
export default function Perkiraan({ kabar, jaga, ingat, awal }: Dasar & { awal: Tujuan }) {
    const [load, ulang] = useManajemen<IsiPerkiraan & { hak: Hak; hariIni: string; pengaruh: IsiPengaruh | null }>({ bagian: "perkiraan" }), d = load.data, [bulan, setBulan] = useState(awal.periode ?? ""), [koreksi, setKoreksi] = useState<Baris | null>(null), { uang, teks } = useSamar();
    if (!d) return <Tunggu load={load} ulang={ulang} label="Perkiraan penjualan" />;
    const pilih = bulan === d.depan ? bulan : d.kini, semua = d.rows.find((r) => r.bulan === pilih && r.divisi === ""), rows = d.rows.filter((r) => r.bulan === pilih && r.divisi !== ""), status = (r: Baris) => (!r.target ? null : r.berjalan >= r.target ? <StatusBadge tone="pos">Target tercapai</StatusBadge> : pakai(r) >= r.target ? <StatusBadge tone="pos">Diperkirakan tercapai</StatusBadge> : r.tinggi >= r.target ? <StatusBadge tone="warn">Belum pasti</StatusBadge> : <StatusBadge tone="neg">Diperkirakan kurang</StatusBadge>);
    return (
        <div className="grid gap-4">
            <Tunggu load={load} ulang={ulang} label="Perkiraan penjualan" />
            <div className="flex flex-wrap items-end gap-3"><div className="fi-segs" role="group" aria-label="Bulan">{[d.kini, d.depan].map((b) => <button key={b} type="button" aria-pressed={pilih === b} onClick={() => { setBulan(b); ingat({ periode: b === d.kini ? "" : b }); }}>{bulanTeks(b)}</button>)}</div><TanyaAi tanya={`Bagaimana perkiraan penjualan ${bulanTeks(pilih)} dibanding target, dan divisi mana yang tertinggal?`} /></div>
            {!semua ? <EmptyState title="Belum bisa diperkirakan" message="Perlu penjualan tiga bulan sebelumnya. Angkanya muncul sendiri sesudah lengkap." /> : <>
                <Section title={`Perkiraan ${bulanTeks(pilih)}`} subtitle={`Sebelum PPN dan sebelum retur. ${semua.hari > 0 ? `Sesudah ${angka(semua.hari)} hari kerja, tersisa ${angka(semua.sisa)}` : "Bulannya belum mulai"}`} actions={d.hak.atur ? <Button onClick={() => setKoreksi(semua)}>Koreksi</Button> : undefined}>
                    <div className="fi-sect-in grid lg:grid-cols-2" style={{ alignItems: "start", gap: "20px 40px" }}>
                        <DaftarNilai label="Perkiraan" items={[{ key: "nilai", nama: semua.koreksi ? "Sesudah dikoreksi" : "Perkiraan", ket: semua.koreksi ? `${semua.koreksi.oleh}, ${waktuWita(semua.koreksi.pada)}: ${teks(semua.koreksi.alasan)}` : undefined, nilai: uang(pakai(semua)) }, ...(semua.koreksi ? [{ key: "asli", nama: "Hitungan aslinya", nilai: uang(semua.nilai) }] : []),
                            { key: "rendah", nama: "Kalau lemah", nilai: uang(semua.rendah) }, { key: "tinggi", nama: "Kalau kuat", nilai: uang(semua.tinggi) }, ...(semua.hari > 0 ? [{ key: "jalan", nama: "Sudah terjual", nilai: uang(semua.berjalan) }] : []),
                            ...(semua.target ? [{ key: "target", nama: "Target", ket: `Dari JKS${semua.tanpaTarget ? `, ${angka(semua.tanpaTarget)} divisi belum punya target, jadi jumlahnya belum lengkap` : ""}. Target adalah yang diinginkan, perkiraan adalah yang mungkin terjadi`, nilai: uang(semua.target), ketNilai: semua.tanpaTarget ? "Belum bisa dinilai" : pakai(semua) >= semua.target ? "Tercapai menurut perkiraan" : `Kurang ${uang(semua.target - pakai(semua))}` }] : []), ...(semua.tahunLalu ? [{ key: "lalu", nama: "Bulan yang sama tahun lalu", nilai: uang(semua.tahunLalu), ketNilai: bandingkan(pakai(semua), semua.tahunLalu) }] : [])]} />
                        <Bulan rows={[...d.riwayat.map((r) => ({ nama: bulanTeks(r.bulan), nilai: r.nilai })), ...d.rows.filter((r) => r.divisi === "" && r.bulan <= pilih).map((r) => ({ nama: bulanTeks(r.bulan), nilai: r.berjalan, sampai: pakai(r), rendah: r.rendah, tinggi: r.tinggi, target: r.target }))]} />
                    </div>
                </Section>
                <Section title="Tiap divisi" subtitle="Satu divisi lebih sulit diperkirakan daripada seluruh perusahaan, jadi kisarannya lebih lebar">
                    <ResponsiveTable title="Divisi" count={rows.length} rows={rows} rowKey={(r) => r.divisi} empty={{ title: "Belum ada divisi yang bisa diperkirakan" }}
                        rincian={{ nama: (r) => r.divisi, isi: (r) => <div className="grid gap-3"><DaftarNilai label={r.divisi} items={[{ key: "a", nama: "Hitungan", nilai: uang(r.nilai), ket: `Antara ${uang(r.rendah)} dan ${uang(r.tinggi)}` }, ...(r.koreksi ? [{ key: "k", nama: "Koreksi", nilai: uang(r.koreksi.nilai), ket: `${r.koreksi.oleh}, ${waktuWita(r.koreksi.pada)}: ${teks(r.koreksi.alasan)}` }] : []), { key: "s", nama: "Cara sederhana, sebagai pembanding", nilai: uang(r.sederhana) }]} />{d.hak.atur && <span className="fi-btnrow"><Button variant="tertiary" onClick={() => setKoreksi(r)}>Koreksi perkiraan</Button></span>}</div> }}
                        columns={[{ key: "divisi", header: "Divisi", cell: (r) => <b>{r.divisi}</b> }, { key: "jalan", header: "Sudah terjual", align: "end", cell: (r) => uang(r.berjalan) }, { key: "nilai", header: "Perkiraan", align: "end", cell: (r) => <>{uang(pakai(r))}{r.koreksi && <><br /><span className="fi-small fi-muted">dikoreksi</span></>}</> }, { key: "target", header: "Target", align: "end", cell: (r) => uang(r.target) }, { key: "status", header: "Status", cell: (r) => status(r) ?? <span className="fi-muted">Tanpa target</span> }, { key: "lalu", header: "Tahun lalu", align: "end", secondary: true, cell: (r) => uang(r.tahunLalu) }]}
                        mobileItem={(r) => <ListItem nama={r.divisi} amount={uang(pakai(r))} badge={status(r) ?? undefined} title={`Perkiraan. ${r.target ? `Targetnya ${uang(r.target)}` : "Tanpa target"}, sudah terjual ${uang(r.berjalan)}`} />} />
                </Section>
                {d.pengaruh && <Pengaruh p={d.pengaruh} />}
                <Tepat perusahaan={d.ketepatan.perusahaan} divisi={d.ketepatan.divisi} />
                <PerkiraanRinci bulan={pilih} berjalan={pilih === d.kini} awal={awal} ingat={ingat} />
            </>}
            {koreksi && <FormKoreksi r={koreksi} jaga={jaga} onTutup={() => setKoreksi(null)} onJadi={() => { setKoreksi(null); ulang(); kabar("Koreksi perkiraan tersimpan. Angka hitungannya tetap ada."); }} />}
        </div>
    );
}
export type IsiBulan = { nama: string; nilai: number; sampai?: number; rendah?: number; tinggi?: number; target?: number | null };
/** Penjualan enam bulan: yang sudah terjadi berwarna penuh, sisa perkiraannya pucat, kisarannya garis tipis, targetnya garis tegak. */
export function Bulan({ rows }: { rows: readonly IsiBulan[] }) {
    const { uang } = useSamar(), maks = Math.max(1, ...rows.flatMap((r) => [r.nilai, r.sampai ?? 0, r.tinggi ?? 0, r.target ?? 0])), p = (n: number) => `${(n / maks) * 100}%`, sama = { position: "absolute" as const, top: 0, bottom: 0, left: 0 };
    return (
        <figure style={{ margin: 0 }}>
            <figcaption className="fi-small fi-muted" style={{ display: "flex", flexWrap: "wrap", gap: "4px 14px", marginBottom: 12 }}>
                <span className="inline-flex items-center gap-1.5"><i aria-hidden style={{ width: 14, height: 10, borderRadius: 2, background: "var(--primary)" }} /> Sudah terjual</span><span className="inline-flex items-center gap-1.5"><i aria-hidden style={{ width: 14, height: 10, borderRadius: 2, background: "var(--primary)", opacity: .45 }} /> Perkiraan sisanya</span>
                <span className="inline-flex items-center gap-1.5"><i aria-hidden style={{ width: 16, height: 2, background: "var(--ink-muted)" }} /> Kisaran</span>{rows.some((r) => r.target) && <span className="inline-flex items-center gap-1.5"><i aria-hidden style={{ width: 2, height: 14, background: "var(--ink)" }} /> Target</span>}
            </figcaption>
            <ul style={{ ...POLOS, display: "grid", gap: 12 }}>{rows.map((r) => <li key={r.nama} style={{ display: "grid", gap: 4 }} title={r.sampai ? `Terjual ${uang(r.nilai)}, perkiraan ${uang(r.sampai)}${r.target ? `, target ${uang(r.target)}` : ""}` : uang(r.nilai)}>
                <span className="fi-small" style={{ display: "flex", justifyContent: "space-between", gap: 12 }}><span>{r.nama}</span><b className="fi-tnum">{uang(r.sampai ?? r.nilai)}</b></span>
                <span aria-hidden style={{ position: "relative", height: 14 }}>
                    {r.sampai !== undefined && <i style={{ ...sama, width: p(r.sampai), background: "var(--primary)", opacity: .45, borderRadius: "0 4px 4px 0" }} />}<i style={{ ...sama, width: p(r.nilai), background: "var(--primary)", borderRadius: "0 4px 4px 0" }} />
                    {r.rendah !== undefined && r.tinggi !== undefined && r.tinggi > r.rendah && <i style={{ position: "absolute", top: 6, height: 2, left: p(r.rendah), width: p(r.tinggi - r.rendah), background: "var(--ink-muted)", boxShadow: "0 0 0 1px var(--surface)" }} />}{r.target ? <i style={{ position: "absolute", top: -3, bottom: -3, left: p(r.target), width: 2, marginLeft: -1, background: "var(--ink)", boxShadow: "0 0 0 1px var(--surface)" }} /> : null}
                </span></li>)}</ul>
        </figure>
    );
}
function Tepat({ perusahaan, divisi }: { perusahaan: Ketepatan[]; divisi: Ketepatan[] }) {
    const rows = perusahaan.map((p) => ({ ...p, divisi: divisi.find((x) => x.hari === p.hari)?.selisih ?? null })), kapan = (h: number) => (h === 0 ? "Sebelum bulannya mulai" : `Sesudah ${h} hari kerja`);
    return (
        <Section title="Seberapa tepat perkiraan ini" subtitle="Rata-rata selisih dari penjualan sebenarnya, bulan yang sudah selesai">
            {!rows.length ? <EmptyState title="Belum ada bulan yang bisa dinilai" /> : <ResponsiveTable title="Ketepatan" rows={rows} rowKey={(r) => String(r.hari)} empty={{ title: "Belum ada" }}
                columns={[{ key: "kapan", header: "Dibuat", cell: (r) => kapan(r.hari) }, { key: "selisih", header: "Seluruh perusahaan", align: "end", cell: (r) => <b>{persen(r.selisih)}</b> }, { key: "divisi", header: "Tiap divisi", align: "end", cell: (r) => persen(r.divisi) }, { key: "sederhana", header: "Cara sederhana", align: "end", cell: (r) => persen(r.sederhana) }, { key: "condong", header: "Condong", secondary: true, cell: (r) => (Math.abs(r.condong) < 0.01 ? "Seimbang" : r.condong > 0 ? `Terlalu tinggi ${persen(r.condong)}` : `Terlalu rendah ${persen(-r.condong)}`) }, { key: "n", header: "Bulan dinilai", align: "end", secondary: true, cell: (r) => angka(r.n) }]}
                mobileItem={(r) => <ListItem nama={kapan(r.hari)} amount={persen(r.selisih)} title={`Tiap divisi ${persen(r.divisi)}, cara sederhana ${persen(r.sederhana)}`} meta={`${angka(r.n)} bulan`} />} />}
            <p className="fi-small fi-muted" style={{ margin: "8px 12px 12px" }}>Penjualan selalu menumpuk di akhir bulan, jadi hari yang tersisa memakai rata-rata bagian akhir tiga bulan sebelumnya. Cara sederhana hanya mengalikan rata-rata harian dengan hari kerja.</p>
        </Section>
    );
}
function FormKoreksi({ r, jaga, onTutup, onJadi }: { r: Baris; jaga: Dasar["jaga"]; onTutup: () => void; onJadi: () => void }) {
    const [f, setF] = useState({ nilai: "", alasan: "" }), [id] = useState(() => crypto.randomUUID()), n = angkaIsian(f.nilai), { uang } = useSamar();
    return (
        <DialogIsian jaga={jaga} terisi={Boolean(f.nilai || f.alasan)} open onClose={onTutup} title="Koreksi perkiraan" description="Dipakai bila Anda tahu sesuatu yang belum terlihat di penjualan. Hitungan aslinya tetap disimpan dan ketepatannya tetap dinilai." facts={[["Bulan", bulanTeks(r.bulan)], ["Untuk", r.divisi || "Seluruh perusahaan"], ["Hitungan sekarang", uang(r.nilai)]]}
            confirmLabel="Simpan koreksi" confirmDisabled={n === null || n < 0 ? "Isi perkiraan barunya" : !f.alasan.trim() ? "Tulis alasannya" : undefined} onConfirm={async () => { await tindak("koreksi", { id, bulan: r.bulan, divisi: r.divisi, nilai: n, alasan: f.alasan }); onJadi(); }}>
            <Isian><IsianRupiah label="Perkiraan baru (Rp)" required nilai={f.nilai} onUbah={(v) => setF({ ...f, nilai: v })} /></Isian>
            <FormField label="Alasan" required>{(a) => <textarea {...a} className="fi-input" rows={2} maxLength={500} value={f.alasan} onChange={(e) => setF({ ...f, alasan: e.target.value })} />}</FormField>
        </DialogIsian>
    );
}
