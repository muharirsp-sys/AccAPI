/*
 * Tujuan: Mencocokkan kode salesman Accurate dan akun aplikasi dengan orangnya (owner Q344, Q353). Yang ditawarkan hanya kemungkinan menurut nama; HRD yang memastikan.
 * Caller: ./Karyawan. Dependensi: GET ?bagian=cocokkan dan ?bagian=susunan, POST daftarkan|daftarkanBanyak|kode|gabungkan /api/karyawan. Main Functions: Cocokkan (default). Side Effects: HTTP. Tidak mengubah Accurate.
 */
"use client";

import { useState } from "react";
import { DialogIsian, POLOS, type Jaga } from "@/app/(dashboard)/gudang/bersama";
import { BarisPonsel } from "@/app/(dashboard)/pengiriman/bersama";
import { Tunggu, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, IsianPanjang, angka } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, EmptyState, ResponsiveTable, Section, StatusBadge } from "@/components/fiori/core";
import { ConfirmDialog, FormField } from "@/components/fiori/interactive";
import type { isiCocokkan } from "@/lib/hr/lihat";
import { FormAlasan, type SusunanKini } from "./Isian";
import { Catatan, Pilih, PilihOrang, Tulis, tindak, useKaryawan, uuid, type Dasar, type Hak } from "./bersama";

type Isi = Awaited<ReturnType<typeof isiCocokkan>> & { hariIni: string; hak: Hak };
type Kelompok = Isi["kelompok"][number];
type Dialog = { jenis: "banyak" } | { jenis: "satu"; k: Kelompok } | { jenis: "ke"; kode: string[]; nama: string; mirip: string } | { jenis: "bukan"; kode: string[]; nama: string } | { jenis: "gabung"; orang: Isi["ganda"][number] };
const kodeTeks = (k: Kelompok["kode"]) => k.map((x) => `${x.kode}${x.divisi ? ` (${x.divisi})` : ""}${x.nonaktif ? ", nonaktif" : ""}`).join("; ");
/** Hanya yang tanpa keraguan yang bisa dicentang sekaligus: belum ada karyawan bernama sama, dan akunnya tidak lebih dari satu. */
const jelas = (k: Kelompok) => !k.mirip.length && k.akun.length <= 1;
export default function Cocokkan({ kabar, jaga, buka }: Dasar) {
    const [load, ulang] = useKaryawan<Isi>({ bagian: "cocokkan" }), [susunan, ulangSusunan] = useKaryawan<SusunanKini>({ bagian: "susunan" }), d = load.data, orang = susunan.data?.orang ?? [];
    const [cari, setCari] = useState(""), [lama, setLama] = useState(false), [pilih, setPilih] = useState<ReadonlySet<string>>(new Set()), [di, setDi] = useState<Dialog | null>(null), [daftarkan, setDaftarkan] = useState<{ id: string; nama: string } | null>(null), [bukan, setBukan] = useState(false), q = cari.trim().toUpperCase();
    const rows = (d?.kelompok ?? []).filter((k) => (lama || k.aktif) && (!q || k.nama.toUpperCase().includes(q) || k.kode.some((x) => x.kode.toUpperCase().includes(q)))), { tampil, lagi } = useSebagian(rows, `${q}|${lama}`);
    if (!d) return <Tunggu load={load} ulang={ulang} label="Kode yang belum dicocokkan" />;
    const jadi = (x: string) => { setDi(null); setDaftarkan(null); setPilih(new Set()); kabar(x); ulang(); ulangSusunan(); }, form = { jaga, onTutup: () => setDi(null), onJadi: jadi }, bisa = rows.filter(jelas), terpilih = d.kelompok.filter((k) => pilih.has(k.kunci)), nonaktif = d.kelompok.filter((k) => !k.aktif).length;
    const aksi = (k: Kelompok) => <span className="fi-btnrow fi-btnrow--teks">
        {k.mirip.map((m) => <Button key={m.id} aria-label={`Satukan ${k.nama} dengan ${m.nama} ${m.nomor}`} onClick={() => setDi({ jenis: "ke", kode: k.kode.map((x) => x.kode), nama: k.nama, mirip: m.id })}>Satukan dengan {m.nomor}</Button>)}
        <Button variant={k.mirip.length ? "tertiary" : "secondary"} aria-label={`Daftarkan ${k.nama}`} onClick={() => setDi({ jenis: "satu", k })}>Daftarkan</Button>
        <Button variant="tertiary" aria-label={`${k.nama} bukan orang`} onClick={() => setDi({ jenis: "bukan", kode: k.kode.map((x) => x.kode), nama: k.nama })}>Bukan orang</Button></span>;
    const ket = (k: Kelompok) => <>{k.akun.length === 1 ? `Akun ${k.akun[0].nama}` : k.akun.length ? `Punya ${k.akun.length} akun, pilih salah satu` : "Tidak punya akun"}{k.mirip.length > 0 && <div><b>Sudah ada karyawan bernama sama: {k.mirip.map((m) => m.nomor).join(", ")}</b></div>}</>;
    return (
        <div className="grid gap-4">
            <Tunggu load={load} ulang={ulang} label="Kode yang belum dicocokkan" />
            {d.ganda.length > 0 && <Section title="Mungkin terdaftar dua kali" subtitle="Nama sama belum tentu orang yang sama"><ul style={POLOS}>{d.ganda.map((g) => <Baris key={g[0].id} judul={g[0].nama} ket={g.map((x) => x.nomor).join(" dan ")}><span className="fi-btnrow fi-btnrow--teks"><Button aria-label={`Gabungkan ${g[0].nama}`} onClick={() => setDi({ jenis: "gabung", orang: g })}>Gabungkan</Button>{g.map((x) => <Button key={x.id} variant="tertiary" aria-label={`Buka profil ${x.nama} ${x.nomor}`} onClick={() => buka({ bagian: "karyawan", id: x.id })}>Buka {x.nomor}</Button>)}</span></Baris>)}</ul></Section>}
            <div className="fi-sect-in" style={{ padding: 0, gap: 8 }}>
                <div style={{ maxWidth: 420 }}><FormField label="Cari kode atau nama">{(a) => <input {...a} type="search" autoComplete="off" className="fi-input" value={cari} onChange={(e) => setCari(e.target.value)} />}</FormField></div>
                {nonaktif > 0 && <label className="fi-check"><input type="checkbox" checked={lama} onChange={(e) => setLama(e.target.checked)} /> Tampilkan juga {angka(nonaktif)} nama yang sudah nonaktif di Accurate</label>}
            </div>
            <ResponsiveTable title="Nama di Accurate yang belum terdaftar" count={rows.length} rows={tampil} rowKey={(k) => k.kunci} selected={pilih} onSelectedChange={(x) => setPilih(x)} selectableRow={jelas} rowLabel={(k) => `Pilih ${k.nama}`}
                actions={<span className="fi-btnrow fi-btnrow--teks">{bisa.length > 0 && <Button variant="tertiary" onClick={() => setPilih(pilih.size ? new Set() : new Set(bisa.map((k) => k.kunci)))}>{pilih.size ? "Hapus centang" : `Centang ${angka(bisa.length)} yang jelas`}</Button>}<Button variant="primary" disabled={!terpilih.length} disabledReason={terpilih.length ? undefined : "Centang dulu orangnya"} onClick={() => setDi({ jenis: "banyak" })}>{terpilih.length ? `Daftarkan ${angka(terpilih.length)} orang` : "Daftarkan yang dicentang"}</Button></span>}
                empty={d.kelompok.length ? { title: "Tidak ada yang cocok", message: "Ubah kata yang dicari, atau tampilkan juga yang sudah nonaktif." } : { title: "Semua kode sudah dicocokkan", message: "Kode baru di Accurate akan muncul di sini." }}
                columns={[{ key: "nama", header: "Nama", cell: (k) => k.nama }, { key: "kode", header: "Kode dan divisi", cell: (k) => <ul style={POLOS}>{k.kode.map((x) => <li key={x.kode}><span className="fi-kode">{x.kode}</span>{x.divisi && ` ${x.divisi}`}{x.nonaktif && <span className="fi-muted"> (nonaktif)</span>}</li>)}</ul> }, { key: "akun", header: "Akun aplikasi", cell: ket }, { key: "aksi", header: "Tindakan", cell: aksi }]}
                mobileItem={(k) => <BarisPonsel nama={k.nama} title={kodeTeks(k.kode)} meta={ket(k)} pilih={jelas(k) ? { label: `Pilih ${k.nama}`, set: pilih, kunci: k.kunci, ganti: setPilih } : undefined} aksi={aksi(k)} />} />
            {lagi}
            {d.bukanNama.length > 0 && <Section title="Kode tanpa nama orang" subtitle="Biasanya kode kantor atau motoris" actions={<Button onClick={() => setDi({ jenis: "bukan", kode: d.bukanNama.map((x) => x.kode), nama: `${d.bukanNama.length} kode` })}>Tandai semuanya bukan orang</Button>}><ul style={POLOS}>{d.bukanNama.map((x) => <Baris key={x.kode} judul={<span className="fi-kode">{x.kode}</span>} ket={[x.nama, x.divisi].filter(Boolean).join(", ")} lencana={<span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" aria-label={`Ini milik karyawan, ${x.kode}`} onClick={() => setDi({ jenis: "ke", kode: [x.kode], nama: x.kode, mirip: "" })}>Ini milik karyawan</Button></span>} />)}</ul></Section>}
            {d.akunLain.length > 0 && <Section title="Akun aplikasi yang belum punya data karyawan" subtitle="Orang kantor, gudang, dan pengemudi yang tidak punya kode di Accurate"><ul style={POLOS}>{d.akunLain.map((x) => <Baris key={x.id} judul={x.nama} ket={x.mirip.length ? `Sudah ada karyawan bernama sama: ${x.mirip.map((m) => m.nomor).join(", ")}` : undefined} lencana={<span className="fi-btnrow fi-btnrow--teks">{x.mirip.map((m) => <Button key={m.id} variant="tertiary" aria-label={`Hubungkan lewat profil ${m.nomor}, ${m.nama}`} onClick={() => buka({ bagian: "karyawan", id: m.id })}>Hubungkan lewat profil {m.nomor}</Button>)}<Button variant={x.mirip.length ? "tertiary" : "secondary"} aria-label={`Daftarkan sebagai karyawan, ${x.nama}`} onClick={() => setDaftarkan(x)}>Daftarkan sebagai karyawan</Button></span>} />)}</ul></Section>}
            {d.bukan.length > 0 && <span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" aria-expanded={bukan} onClick={() => setBukan(!bukan)}>{bukan ? "Sembunyikan" : "Lihat"} {angka(d.bukan.length)} kode yang ditandai bukan orang</Button></span>}
            {bukan && <Section title="Bukan orang"><ul style={POLOS}>{d.bukan.map((x) => <Baris key={x.kode} judul={<span className="fi-kode">{x.kode}</span>} ket={`${x.nama ? `${x.nama}. ` : ""}${x.alasan}, ditandai ${x.oleh}`} lencana={<StatusBadge tone="neu">Bukan orang</StatusBadge>}><span className="fi-btnrow fi-btnrow--teks"><Button variant="tertiary" aria-label={`Kode ${x.kode} milik karyawan`} onClick={() => setDi({ jenis: "ke", kode: [x.kode], nama: x.kode, mirip: "" })}>Ini milik karyawan</Button></span></Baris>)}</ul></Section>}
            {!d.kelompok.length && !d.bukanNama.length && !d.akunLain.length && !d.ganda.length && <EmptyState title="Tidak ada lagi yang perlu dicocokkan" />}
            <ConfirmDialog open={di?.jenis === "banyak"} onClose={() => setDi(null)} title={`Daftarkan ${angka(terpilih.length)} orang?`} description="Kode dan akunnya langsung tersambung. Status kerja dan jabatannya diisi sesudahnya di profil masing-masing." facts={[["Kode Accurate", angka(terpilih.reduce((n, k) => n + k.kode.length, 0))], ["Punya akun aplikasi", angka(terpilih.filter((k) => k.akun.length === 1).length)]]} confirmLabel={`Daftarkan ${angka(terpilih.length)} orang`}
                onConfirm={async () => { await tindak("daftarkanBanyak", { orang: terpilih.map((k) => ({ id: uuid(), nama: k.nama, noHp: "", userId: k.akun[0]?.id ?? null, kode: k.kode.map((x) => x.kode) })) }); jadi(`${angka(terpilih.length)} orang terdaftar.`); }} />
            <ConfirmDialog open={daftarkan !== null} onClose={() => setDaftarkan(null)} title={`Daftarkan ${daftarkan?.nama ?? ""}?`} description="Akun ini langsung tersambung, jadi orangnya bisa membuka Halaman Saya." confirmLabel="Daftarkan" onConfirm={async () => { if (!daftarkan) return; const r = await tindak("daftarkan", { id: uuid(), nama: daftarkan.nama, noHp: "", userId: daftarkan.id, kode: [] }); jadi(`${daftarkan.nama} terdaftar dengan nomor ${String(r.nomor)}.`); }} />
            {di?.jenis === "satu" && <FormSatu k={di.k} {...form} />}
            {di?.jenis === "ke" && <FormKe {...di} orang={orang} mirip={d.kelompok.flatMap((k) => k.mirip)} pilihan={di.mirip} {...form} />}
            {di?.jenis === "gabung" && <FormGabung orang={di.orang} {...form} />}
            {di?.jenis === "bukan" && <FormAlasan judul={`${di.nama} bukan orang?`} ket={`Kode ${di.kode.join(", ")} tidak akan ditawarkan lagi. Bisa diubah kapan saja, dan Accurate tidak ikut berubah.`} tombol="Tandai bukan orang" label="Kode ini dipakai untuk apa" jaga={jaga} onTutup={form.onTutup} onKirim={async (alasan) => { await tindak("kode", { kode: di.kode, karyawanId: null, alasan }); jadi(`${angka(di.kode.length)} kode ditandai bukan orang.`); }} />}
        </div>
    );
}
type Bentuk = { jaga: Jaga; onTutup: () => void; onJadi: (teks: string) => void };
/** Nama sama tetapi orangnya bisa berbeda: kode yang bukan miliknya tinggal dilepas centangnya. */
function FormSatu({ k, jaga, onTutup, onJadi }: Bentuk & { k: Kelompok }) {
    const semula = { nama: k.nama, noHp: "", userId: k.akun.length === 1 ? k.akun[0].id : "", kode: k.kode.map((x) => x.kode) }, [f, setF] = useState(semula), [id] = useState(uuid);
    return (
        <DialogIsian jaga={jaga} terisi={JSON.stringify(f) !== JSON.stringify(semula)} open onClose={onTutup} title={`Daftarkan ${k.nama}`} confirmLabel="Daftarkan" confirmDisabled={!f.nama.trim() ? "Isi namanya" : !f.kode.length ? "Centang sedikitnya satu kode" : undefined} onConfirm={async () => { const r = await tindak("daftarkan", { id, ...f, userId: f.userId || null }); onJadi(`${f.nama.trim()} terdaftar dengan nomor ${String(r.nomor)}.`); }}>
            <Tulis label="Nama lengkap" maks={120} nilai={f.nama} onUbah={(nama) => setF({ ...f, nama })} />
            <fieldset style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}><legend className="fi-label" style={{ padding: 0 }}>Kode miliknya</legend>{k.kode.map((x) => <label key={x.kode} className="fi-check"><input type="checkbox" checked={f.kode.includes(x.kode)} onChange={(e) => setF({ ...f, kode: e.target.checked ? [...f.kode, x.kode] : f.kode.filter((y) => y !== x.kode) })} /> <span className="fi-kode">{x.kode}</span> {x.divisi}{x.nonaktif ? " (nonaktif)" : ""}</label>)}</fieldset>
            {k.kode.length > 1 && <Catatan>Lepas centang kode yang ternyata milik orang lain. Kode itu tetap ada di daftar.</Catatan>}
            <Tulis label="Nomor ponsel" wajib={false} mode="tel" maks={30} nilai={f.noHp} onUbah={(noHp) => setF({ ...f, noHp })} />
            {k.akun.length > 0 && <Pilih label="Akun aplikasi" wajib={false} kosong="Tidak dihubungkan" isi={k.akun.map((x) => [x.id, x.nama] as const)} nilai={f.userId} onUbah={(userId) => setF({ ...f, userId })} />}
        </DialogIsian>
    );
}
function FormKe({ kode, nama, orang, mirip, pilihan, jaga, onTutup, onJadi }: Bentuk & { kode: string[]; nama: string; orang: SusunanKini["orang"]; mirip: Kelompok["mirip"]; pilihan: string }) {
    const [ke, setKe] = useState(pilihan), semua = [...orang.map((o) => ({ id: o.id, nama: o.nama, jabatan: o.jabatan })), ...mirip.filter((m) => !orang.some((o) => o.id === m.id)).map((m) => ({ id: m.id, nama: `${m.nama} (${m.nomor})`, jabatan: "" }))], unik = [...new Map(semua.map((x) => [x.id, x])).values()];
    return <DialogIsian jaga={jaga} terisi={ke !== pilihan} open onClose={onTutup} title={`${nama} milik siapa?`} description={`Kode ${kode.join(", ")} disambungkan ke karyawan yang sudah terdaftar.`} confirmLabel="Sambungkan" confirmDisabled={ke ? undefined : "Pilih karyawannya"} onConfirm={async () => { await tindak("kode", { kode, karyawanId: ke }); onJadi(`Kode ${kode.join(", ")} tersambung ke ${unik.find((o) => o.id === ke)?.nama ?? "karyawan itu"}.`); }}><PilihOrang label="Karyawan" orang={unik} nilai={ke} onUbah={setKe} /></DialogIsian>;
}
function FormGabung({ orang, jaga, onTutup, onJadi }: Bentuk & { orang: Isi["ganda"][number] }) {
    const isi = orang.map((o) => [o.id, `${o.nama}, ${o.nomor}`] as const), [f, setF] = useState({ dari: "", ke: "", alasan: "" });
    return (
        <DialogIsian jaga={jaga} terisi={f.dari + f.ke + f.alasan !== ""} open onClose={onTutup} title="Gabungkan pendaftaran" description="Pendaftaran yang ditutup hanya boleh yang belum punya jabatan, absen, atau pengajuan. Kode dan akunnya ikut pindah." confirmLabel="Gabungkan" confirmDisabled={!f.dari || !f.ke ? "Pilih yang ditutup dan yang dipakai" : f.dari === f.ke ? "Pilih dua nomor yang berbeda" : !f.alasan.trim() ? "Tulis bagaimana memastikannya" : undefined} onConfirm={async () => { await tindak("gabungkan", f); onJadi("Dua pendaftaran sudah digabungkan."); }}>
            <Pilih label="Yang ditutup" isi={isi} nilai={f.dari} onUbah={(dari) => setF({ ...f, dari })} /><Pilih label="Yang tetap dipakai" isi={isi.filter(([k]) => k !== f.dari)} nilai={f.ke} onUbah={(ke) => setF({ ...f, ke })} />
            <IsianPanjang label="Bagaimana Anda memastikan keduanya orang yang sama" required maks={300} nilai={f.alasan} onUbah={(alasan) => setF({ ...f, alasan })} />
        </DialogIsian>
    );
}
