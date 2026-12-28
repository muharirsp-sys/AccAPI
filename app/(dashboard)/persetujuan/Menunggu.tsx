/*
 * Tujuan: Pengajuan yang menunggu keputusan akun ini dari semua bagian (owner Q794, Q796-Q798, Q1136). Rinciannya selalu tampil sebelum diputuskan; hanya yang tidak menyangkut uang bisa disetujui beberapa sekaligus.
 * Caller: ./Persetujuan. Dependensi: GET ?bagian=tunggu, POST putus|putusBanyak|minta /api/persetujuan. Main Functions: Menunggu (default). Side Effects: HTTP.
 */
"use client";

import Link from "next/link";
import { useState } from "react";
import { DialogIsian, POLOS } from "@/app/(dashboard)/gudang/bersama";
import type { Bentuk } from "@/app/(dashboard)/karyawan/Kerangka";
import { Catatan, Pilih, uuid } from "@/app/(dashboard)/karyawan/bersama";
import { Tunggu, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, IsianPanjang, angka, uang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, EmptyState, Section } from "@/components/fiori/core";
import { JENIS_SETUJU, MASSAL, MAKS_MASSAL, TOLAK_MIN, hariTunggu, type JenisSetuju } from "@/lib/persetujuan/aturan";
import type { BarisLayar } from "@/lib/persetujuan/lihat";
import { waktuWita } from "@/lib/tampil";
import { Perhatian, Rincian, tindak, useSetuju, type Dasar, type DataTunggu } from "./bersama";

const kunci = (b: BarisLayar) => `${b.jenis}:${b.id}`, umur = (sejak: string, kini: string) => { const n = hariTunggu(sejak, Date.parse(kini)); return n ? `sudah ${angka(n)} hari` : "hari ini"; };
type Langkah = "setuju" | "tolak" | "minta";
export default function Menunggu({ kabar, jaga }: Dasar) {
    const [load, ulang] = useSetuju<DataTunggu>({ bagian: "tunggu" }), d = load.data, [jenis, setJenis] = useState(""), [pilih, setPilih] = useState<ReadonlySet<string>>(new Set()), [di, setDi] = useState<{ b: BarisLayar; langkah: Langkah } | null>(null), [banyak, setBanyak] = useState(false);
    const ada = [...new Set(d?.rows.map((b) => b.jenis))], pakai = ada.includes(jenis as JenisSetuju) ? jenis : "", rows = (d?.rows ?? []).filter((b) => !pakai || b.jenis === pakai), { tampil, lagi } = useSebagian(rows, pakai);
    if (!d) return <Tunggu load={load} ulang={ulang} label="Persetujuan" />;
    // Yang perlu diperhatikan dan yang butuh alasan tetap satu per satu.
    const bisaBanyak = (b: BarisLayar) => MASSAL.includes(b.jenis) && !b.perhatian.length && !b.sendiri && !b.wajib, terpilih = rows.filter((b) => pilih.has(kunci(b)) && bisaBanyak(b)), jadi = (t: string) => { setDi(null); setBanyak(false); setPilih(new Set()); kabar(t); ulang(); };
    return (
        <div className="grid gap-4">
            <Tunggu load={load} ulang={ulang} label="Persetujuan" />
            <Section title="Menunggu keputusan Anda" subtitle={d.rows.length ? `${angka(d.rows.length)} pengajuan. Yang perlu diperhatikan dan paling lama menunggu di atas.` : undefined}
                actions={terpilih.length ? <Button variant="primary" onClick={() => setBanyak(true)}>Setujui {angka(terpilih.length)} yang dipilih</Button> : undefined}>
                {ada.length > 1 && <div className="fi-sect-in" style={{ maxWidth: 360 }}><Pilih label="Jenis pengajuan" wajib={false} nilai={pakai} onUbah={setJenis} kosong="Semua jenis" isi={ada.map((j) => [j, `${JENIS_SETUJU[j].nama} (${angka(d.rows.filter((b) => b.jenis === j).length)})`] as const)} /></div>}
                {rows.length ? <><ul style={POLOS}>{tampil.map((b) => <Satu key={kunci(b)} b={b} kini={d.kini} onLangkah={(langkah) => setDi({ b, langkah })} pilih={bisaBanyak(b) ? { set: pilih.has(kunci(b)), ganti: (x) => setPilih((s) => { const n = new Set(s); if (x) n.add(kunci(b)); else n.delete(kunci(b)); return n; }) } : undefined} />)}</ul>{lagi}</>
                    : <EmptyState title="Tidak ada yang menunggu Anda" message="Pengajuan dari bagian yang keputusannya dipercayakan kepada Anda tampil di sini." />}
            </Section>
            {d.buka.length > 0 && <Section title="Diputuskan di layarnya sendiri" subtitle="Berkas, foto, atau hitungannya harus dilihat dulu."><ul style={POLOS}>{d.buka.map((x) => <Baris key={x.nama} judul={x.nama} ket={`${angka(x.jumlah)} menunggu, yang paling lama ${umur(x.sejak, d.kini)}`} lencana={<Link className="fi-btn fi-btn--secondary" href={x.href} aria-label={`Buka ${x.nama}`}>Buka</Link>} />)}</ul></Section>}
            {di && <Putus {...di} jaga={jaga} onTutup={() => { setDi(null); ulang(); }} onJadi={jadi} />}
            {banyak && <Banyak rows={terpilih.slice(0, MAKS_MASSAL)} jaga={jaga} onTutup={() => { setBanyak(false); ulang(); }} onJadi={jadi} />}
        </div>
    );
}
function Satu({ b, kini, onLangkah, pilih }: { b: BarisLayar; kini: string; onLangkah: (l: Langkah) => void; pilih?: { set: boolean; ganti: (x: boolean) => void } }) {
    const j = JENIS_SETUJU[b.jenis], tanya = b.tanya[0];
    return (
        <Baris judul={b.judul} ket={`${j.nama}. Diajukan ${b.pengaju}, ${waktuWita(b.diajukan)} WITA, ${umur(b.diajukan, kini)}${b.mewakili ? `. Anda mewakili ${b.mewakili.nama}` : ""}`} lencana={b.nilai !== null ? <b style={{ whiteSpace: "nowrap" }}>{uang(b.nilai)}</b> : undefined}>
            <Perhatian isi={b.sendiri ? ["Ini pengajuan Anda sendiri", ...b.perhatian] : b.perhatian} />
            {tanya && <Catatan>{tanya.jawab ? `${tanya.kepada} menjawab "${tanya.isi}": ${tanya.jawab}` : `Menunggu jawaban ${tanya.kepada}: ${tanya.isi}`}</Catatan>}
            {pilih && <label className="fi-check"><input type="checkbox" checked={pilih.set} onChange={(e) => pilih.ganti(e.target.checked)} />Pilih {b.judul}</label>}
            <span className="fi-btnrow fi-btnrow--teks">
                <Button aria-label={`Setujui ${b.judul}`} onClick={() => onLangkah("setuju")}>Setujui</Button><Button variant="tertiary" aria-label={`Tolak ${b.judul}`} onClick={() => onLangkah("tolak")}>Tolak</Button>
                {!b.sendiri && <Button variant="tertiary" aria-label={`Minta penjelasan ${b.judul}`} onClick={() => onLangkah("minta")}>Minta penjelasan</Button>}
                {!b.mewakili && <Link className="fi-btn fi-btn--tertiary" href={j.layar} aria-label={`Buka layar ${j.nama.toLowerCase()} untuk ${b.judul}`}>Buka layarnya</Link>}
            </span>
        </Baris>
    );
}
const JUDUL: Record<Langkah, [string, string]> = { setuju: ["Setujui pengajuan ini?", "Setujui"], tolak: ["Tolak pengajuan ini?", "Tolak"], minta: ["Minta penjelasan", "Kirim pertanyaan"] };
function Putus({ b, langkah, jaga, onTutup, onJadi }: Bentuk & { b: BarisLayar; langkah: Langkah }) {
    const [id] = useState(uuid), [ket, setKet] = useState(""), setuju = langkah === "setuju", perlu = !setuju || b.sendiri || b.wajib !== "", isi = ket.trim();
    const kurang = perlu && !isi ? (langkah === "minta" ? "Tulis pertanyaannya" : "Tulis alasannya") : langkah === "tolak" && isi.length < TOLAK_MIN ? `Alasan minimal ${TOLAK_MIN} huruf` : undefined, asal = { id, jenis: b.jenis, objekId: b.id };
    return (
        <DialogIsian jaga={jaga} terisi={ket !== ""} open onClose={onTutup} title={JUDUL[langkah][0]} confirmLabel={JUDUL[langkah][1]} cancelLabel="Kembali" tone={langkah === "tolak" ? "negative" : "primary"} confirmDisabled={kurang}
            onConfirm={async () => {
                if (langkah === "minta") { await tindak("minta", { ...asal, isi: ket }); onJadi(`Pertanyaan dikirim ke ${b.pengaju}.`); return; }
                const h = await tindak("putus", { ...asal, sidik: b.sidik, putusan: langkah, alasan: ket }) as { pesan?: string };
                onJadi(`${b.judul} ${setuju ? "disetujui" : "ditolak"}.${h.pesan ? ` ${h.pesan}` : ""}`);
            }}>
            <div className="grid gap-3">
                <div style={{ overflowWrap: "anywhere" }}><b>{b.judul}</b><div className="fi-small fi-muted">{JENIS_SETUJU[b.jenis].nama}. Diajukan {b.pengaju}, {waktuWita(b.diajukan)} WITA</div>{b.nilai !== null && <div><b>{uang(b.nilai)}</b></div>}</div>
                <Perhatian isi={b.perhatian} />
                <Rincian rinci={b.rinci} />
                {b.tanya.filter((t) => t.jawab).map((t) => <Catatan key={t.id}>{t.oleh} bertanya: {t.isi}<br />{t.kepada} menjawab: {t.jawab}</Catatan>)}
                {b.mewakili && langkah !== "minta" && <Catatan>Tercatat sebagai keputusan Anda, mewakili {b.mewakili.nama}.</Catatan>}
                <IsianPanjang label={langkah === "minta" ? `Pertanyaan untuk ${b.pengaju}` : perlu ? "Alasan" : "Catatan"} required={perlu} nilai={ket} onUbah={setKet} maks={langkah === "minta" ? 500 : 300} help={!setuju ? undefined : b.wajib || (b.sendiri ? "Pengajuan Anda sendiri harus disertai alasan." : undefined)} />
            </div>
        </DialogIsian>
    );
}
function Banyak({ rows, jaga, onTutup, onJadi }: Bentuk & { rows: BarisLayar[] }) {
    const [id] = useState(() => rows.map(uuid));
    return (
        <DialogIsian jaga={jaga} terisi={false} open onClose={onTutup} title={`Setujui ${angka(rows.length)} pengajuan ini?`} confirmLabel={`Setujui ${angka(rows.length)} pengajuan`} cancelLabel="Kembali"
            onConfirm={async () => {
                const h = await tindak("putusBanyak", { rows: rows.map((b, i) => ({ id: id[i], jenis: b.jenis, objekId: b.id, sidik: b.sidik })) }) as { berhasil: number; gagal: { objekId: string; sebab: string }[] };
                onJadi(`${angka(h.berhasil)} pengajuan disetujui.${h.gagal.length ? ` ${angka(h.gagal.length)} belum: ${h.gagal.map((g) => `${rows.find((b) => b.id === g.objekId)?.judul ?? g.objekId} (${g.sebab})`).join("; ")}` : ""}`);
            }}>
            <ul className="fi-titik">{rows.map((b) => <li key={kunci(b)} style={{ overflowWrap: "anywhere" }}><b>{b.judul}</b><br /><span className="fi-small">{b.rinci.map(([k, v]) => `${k}: ${v}`).join(". ")}</span></li>)}</ul>
        </DialogIsian>
    );
}
