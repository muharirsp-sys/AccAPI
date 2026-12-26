/*
 * Tujuan: Dana Marketing, bagian Pindah dana (owner Q245): permintaan memindahkan dana antar sumber dalam satu principal, keputusan penyetuju, dan saldo sebelum serta sesudahnya.
 * Caller: ./DanaMarketing. Dependensi: GET /api/dana?bagian=pindah, POST minta_pindah|putus_pindah. Main Functions: Pindah (default), FormPindah. Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian, Isian, POLOS } from "@/app/(dashboard)/gudang/bersama";
import { Tunggu, angkaIsian } from "@/app/(dashboard)/pusat-barang/bersama";
import { IsianRupiah } from "@/app/(dashboard)/kas-bank/bersama";
import { Button, EmptyState, KeyValues, Section, StatusBadge } from "@/components/fiori/core";
import { ConfirmDialog, FormField } from "@/components/fiori/interactive";
import type { BarisPindah } from "@/lib/dana/lihat";
import { rupiah } from "@/lib/laporan-harian/ui";
import { waktuWita } from "@/lib/tampil";
import { tindak, useDana, type Dasar } from "./bersama";

const STATUS = { menunggu: { label: "Menunggu keputusan", tone: "warn" }, disetujui: { label: "Disetujui", tone: "pos" }, ditolak: { label: "Ditolak", tone: "neg" }, batal: { label: "Dibatalkan", tone: "neu" } } as const;
type Putus = { p: BarisPindah; ke: "disetujui" | "ditolak" | "batal" };
export default function Pindah({ d, hak, principal, kabar, jaga }: Dasar) {
    const [load, ulang] = useDana<{ rows: BarisPindah[] }>({ bagian: "pindah" }), rows = (load.data?.rows ?? []).filter((p) => !principal || p.principal === principal), [minta, setMinta] = useState(false), [putus, setPutus] = useState<Putus | null>(null), nama = (c: string) => d.principal.find((x) => x.code === c)?.nama ?? c;
    const boleh = d.sumber.filter((s) => s.aktif && s.bolehPindah && s.masa !== "lewat" && s.buku.tersedia > 0 && d.sumber.some((t) => t.id !== s.id && t.aktif && t.principal === s.principal)), tombol = hak.catat ? <Button variant="primary" disabled={!boleh.length} disabledReason="Belum ada dana yang suratnya membolehkan dipindah" onClick={() => setMinta(true)}>Minta pindah dana</Button> : undefined;
    return (
        <div className="grid gap-4">
            <Section title="Pindah dana" subtitle="Hanya bila surat principal membolehkan, dan disetujui orang yang berbeda dari yang meminta" actions={rows.length ? tombol : undefined}>
                {!load.data ? <Tunggu load={load} ulang={ulang} label="Pemindahan dana" /> : !rows.length ? <EmptyState title="Belum ada pemindahan dana" message={hak.catat ? "Permintaan yang dikirim tampil di sini beserta saldo sebelum dan sesudahnya." : "Permintaan dari petugas Promo tampil di sini."} action={tombol} />
                    : <ul style={POLOS}>{rows.map((p) => <li key={p.id} className="fi-sect-in" style={{ borderTop: "1px solid var(--line)", gap: 10 }}>
                        <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "start", gap: "6px 16px" }}><div><b style={{ fontSize: "1.0625rem" }}>{rupiah(p.nilai)}</b><br /><span>{p.dari} ke {p.ke}</span></div><StatusBadge tone={STATUS[p.status].tone}>{STATUS[p.status].label}</StatusBadge></div>
                        <KeyValues align="start" items={[["Principal", nama(p.principal)], ["Alasan", p.alasan], ["Bukti", p.bukti], ...(p.ketentuan ? [["Ketentuan surat", p.ketentuan] as [string, string]] : []), ...(p.saldo ? [[p.status === "menunggu" ? `${p.dari}, bila disetujui` : p.dari, `${rupiah(p.saldo.dariSebelum)} menjadi ${rupiah(p.saldo.dariSesudah)}`] as [string, string], [p.status === "menunggu" ? `${p.ke}, bila disetujui` : p.ke, `${rupiah(p.saldo.keSebelum)} menjadi ${rupiah(p.saldo.keSesudah)}`] as [string, string]] : []), ["Diminta", `${p.mintaNama}, ${waktuWita(p.mintaPada)}`], ...(p.putusNama ? [["Diputuskan", `${p.putusNama}, ${waktuWita(p.putusPada!)}${p.putusCatatan ? `. ${p.putusCatatan}` : ""}`] as [string, string]] : [])]} />
                        {p.status === "menunggu" && (p.mintaId === hak.id ? <div className="fi-btnrow"><Button variant="tertiary" onClick={() => setPutus({ p, ke: "batal" })}>Batalkan permintaan</Button>{hak.setuju && <span className="fi-small fi-muted">Permintaan Anda sendiri diputuskan orang lain.</span>}</div>
                            : hak.setuju && <div className="fi-btnrow"><Button variant="primary" disabled={(p.saldo?.dariSesudah ?? 0) < 0} disabledReason={`Dana di ${p.dari} tidak cukup lagi`} onClick={() => setPutus({ p, ke: "disetujui" })}>Setujui</Button><Button onClick={() => setPutus({ p, ke: "ditolak" })}>Tolak</Button></div>)}
                    </li>)}</ul>}
            </Section>
            {minta && <FormPindah sumber={d.sumber} boleh={boleh} jaga={jaga} nama={nama} onTutup={() => setMinta(false)} onJadi={() => { setMinta(false); ulang(); kabar("Permintaan pindah dana dikirim ke penyetuju."); }} />}
            <ConfirmDialog open={putus !== null} onClose={() => setPutus(null)} title={putus?.ke === "disetujui" ? "Setujui pemindahan ini?" : putus?.ke === "ditolak" ? "Tolak pemindahan ini?" : "Batalkan permintaan ini?"} description={putus?.ke === "disetujui" ? "Saldo kedua sumber dana berubah saat ini juga." : "Saldonya tidak berubah."} facts={putus ? [["Dari", putus.p.dari], ["Ke", putus.p.ke], ["Nilai", rupiah(putus.p.nilai)]] : []} reason={putus?.ke === "ditolak" ? { label: "Alasannya" } : undefined}
                confirmLabel={putus?.ke === "disetujui" ? "Setujui" : putus?.ke === "ditolak" ? "Tolak" : "Batalkan permintaan"} cancelLabel="Kembali" tone={putus?.ke === "disetujui" ? "primary" : "negative"} onConfirm={async (catatan) => { const x = putus!; await tindak("putus_pindah", { id: x.p.id, putusan: x.ke, catatan }); setPutus(null); ulang(); kabar(x.ke === "disetujui" ? "Pemindahan dana disetujui." : x.ke === "ditolak" ? "Pemindahan dana ditolak." : "Permintaan dibatalkan."); }} />
        </div>
    );
}
function FormPindah({ sumber, boleh, jaga, nama, onTutup, onJadi }: { sumber: Dasar["d"]["sumber"]; boleh: Dasar["d"]["sumber"]; jaga: Dasar["jaga"]; nama: (c: string) => string; onTutup: () => void; onJadi: () => void }) {
    const semula = { dariId: "", keId: "", nilai: "", alasan: "", bukti: "" }, [f, setF] = useState(semula), [id] = useState(() => crypto.randomUUID()), dari = boleh.find((s) => s.id === f.dariId), tujuan = dari ? sumber.filter((s) => s.aktif && s.id !== dari.id && s.principal === dari.principal) : [], ke = tujuan.find((s) => s.id === f.keId), nilai = angkaIsian(f.nilai);
    return (
        <DialogIsian jaga={jaga} terisi={JSON.stringify(f) !== JSON.stringify(semula)} open onClose={onTutup} title="Minta pindah dana" description="Saldonya baru berubah sesudah disetujui." confirmLabel="Kirim permintaan" confirmDisabled={!dari ? "Pilih sumber asalnya" : !ke ? "Pilih sumber tujuannya" : !nilai || nilai <= 0 ? "Isi nilainya" : nilai > dari.buku.tersedia ? "Melebihi dana yang bisa dipakai" : !f.alasan.trim() ? "Tulis alasannya" : !f.bukti.trim() ? "Isi buktinya" : undefined}
            facts={dari ? [[dari.nama, `${rupiah(dari.buku.tersedia)}${nilai ? ` menjadi ${rupiah(dari.buku.tersedia - nilai)}` : ""}`], ...(ke ? [[ke.nama, `${rupiah(ke.buku.tersedia)}${nilai ? ` menjadi ${rupiah(ke.buku.tersedia + nilai)}` : ""}`] as [string, string]] : []), ["Ketentuan surat", dari.ketentuan]] : undefined} factsAlign="start" onConfirm={async () => { await tindak("minta_pindah", { id, ...f, nilai }); onJadi(); }}>
            <Isian>
                <FormField label="Dari" required>{(a) => <select {...a} className="fi-input" value={f.dariId} onChange={(e) => setF({ ...f, dariId: e.target.value, keId: "" })}><option value="">Pilih sumber dana</option>{boleh.map((s) => <option key={s.id} value={s.id}>{nama(s.principal)}: {s.nama}</option>)}</select>}</FormField>
                <FormField label="Ke" required>{(a) => <select {...a} className="fi-input" value={f.keId} onChange={(e) => setF({ ...f, keId: e.target.value })}><option value="">{dari ? "Pilih sumber dana" : "Pilih asalnya dulu"}</option>{tujuan.map((s) => <option key={s.id} value={s.id}>{s.nama}</option>)}</select>}</FormField>
                <IsianRupiah label="Nilai (Rp)" required nilai={f.nilai} onUbah={(v) => setF({ ...f, nilai: v })} />
                <FormField label="Bukti" required help="Nomor surat atau pesan dari principal.">{(a) => <input {...a} className="fi-input" maxLength={200} value={f.bukti} onChange={(e) => setF({ ...f, bukti: e.target.value })} />}</FormField>
            </Isian>
            <FormField label="Alasan" required>{(a) => <input {...a} className="fi-input" maxLength={500} value={f.alasan} onChange={(e) => setF({ ...f, alasan: e.target.value })} />}</FormField>
        </DialogIsian>
    );
}
