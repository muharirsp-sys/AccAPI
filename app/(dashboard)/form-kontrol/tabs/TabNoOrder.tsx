/*
 * Tujuan: "Toko tidak order" (Fiori S5, it05, ponsel dulu): toko berstatus tidak order pada tanggal rute, alasan dari server (R01–R15) + catatan
 *   per toko, disimpan per baris; galat muat ≠ kosong.
 * Caller: form-kontrol/FormKontrol.tsx (shell tab, default export `({ scope })`).
 * Dependensi: GET /api/form-kontrol/ao-control + /reasons, POST /api/form-kontrol/ao-control; ../shared (Scope, AoRow, Reason,
 *   principalAwal, penjelasanTanpaJks, useDebounced, dariSalinan); ../lapangan (bacaFk, kirimFk, keBarisRute); components/fiori/*; lib/rekapan-nota/ui (tanggalPanjang).
 * Main Functions: TabNoOrder.
 * Side Effects: HTTP GET; POST ao-control (status not_order + alasan) per toko — payload sama dengan kode lama.
 * FK-MSM3: 409 toko tidak lagi di rute → daftar dimuat ulang, penolakannya tampil di strip tingkat tab bernama toko (bertahan
 *   melewati muat ulang, tidak lenyap bersama barisnya); isian belum disimpan toko yang MASIH ada ikut terbawa melewati muat ulang.
 */
"use client";

import { useCallback, useId, useMemo, useState, type ReactNode } from "react";
import { CalendarDays, RefreshCw, Save } from "lucide-react";
import { Button, EmptyState, ErrorState, MessageStrip, Section, Skeleton, StatusBadge, Nama } from "@/components/fiori/core";
import { FormField, useLoad, useUnsavedGuard, type Load } from "@/components/fiori/interactive";
import { tanggalPanjang } from "@/lib/rekapan-nota/ui";
import { TOKO_TUTUP_CODE } from "@/lib/form-kontrol/constants";
import { type Scope, type AoRow, type Reason, dariSalinan, penjelasanTanpaJks, principalAwal, useDebounced, useIzinFk } from "../shared";
import { bacaFk, ditolakBukanRute, keBarisRute, kirimFk, useHariBeku } from "../lapangan";

type Alasan = { reasonCode: string; note: string };
/** `lama` = daftarnya dari simpanan ponsel: toko di dalamnya bisa sudah order sejak disimpan. */
type Data = { rows: AoRow[]; reasons: Reason[]; lama?: boolean };
type Isian = { dari?: Data; kunci?: string; ubah: Record<string, Alasan>; simpan: Record<string, Alasan> };

/**
 * Isian milik data yang sedang tampil. Muat ulang daftar yang SAMA (salesman|principal|tanggal): ketikan belum disimpan untuk toko yang masih
 * ada ikut terbawa (FK-MSM3), alasan tersimpan sesi ini diganti data server. Daftar lain (kunci berganti) = isian kosong.
 */
const dasar = (i: Isian, data: Data | undefined, kunci: string): Isian => (data && i.dari === data ? i : {
    dari: data, kunci, simpan: {},
    ubah: i.kunci === kunci && data ? Object.fromEntries(Object.entries(i.ubah).filter(([c]) => data.rows.some((r) => r.custCode === c))) : {},
});
const alamatRute = (salesCode: string, principle: string, date: string) => `/api/form-kontrol/ao-control?${new URLSearchParams({ date, principle, salesCode })}`;
const tersimpanDi = (i: Isian, r: AoRow): Alasan => i.simpan[r.custCode] ?? { reasonCode: r.noOrderReasonCode ?? "", note: r.noOrderNote ?? "" };

export default function TabNoOrder({ scope }: { scope: Scope }) {
    const judulId = useId();
    const salesman = Boolean(scope.salesCode);
    const tim = scope.allowedSalesCodes;
    // Salesman: hari ini WITA dibekukan saat layar dibuka (lewat 00.00 isian tidak hilang; strip menawarkan hari baru).
    const beku = useHariBeku();
    const [tanggalPilih, setTanggalPilih] = useState(beku.hari);
    const tanggal = salesman ? beku.hari : tanggalPilih;
    // Principal = JKS aktif cakupan (FK-MSM butir 1); satu = langsung terpilih.
    const daftarPrincipal = scope.principles ?? [];
    const tanpaJks = penjelasanTanpaJks(scope);
    const [principle, setPrinciple] = useState(() => principalAwal(scope));
    const [kodeIsian, setKodeIsian] = useState(scope.salesCode ?? "");
    const salesCode = useDebounced(kodeIsian.trim(), 400);
    const tanpaIzin = useIzinFk("submit");

    const loader = useCallback(async (): Promise<Load<Data>> => {
        if (!salesCode || !principle) return { status: "siap", data: { rows: [], reasons: [] } };
        const [ao, alasan] = await Promise.all([
            bacaFk(alamatRute(salesCode, principle, tanggal), (d) => keBarisRute(d.rows, principle).filter((r) => r.status === "not_order" && !r.tujuan)),
            bacaFk("/api/form-kontrol/reasons", (d) => (Array.isArray(d.rows) ? d.rows : []) as Reason[]),
        ]);
        if (ao.status !== "siap") return { status: "galat", error: `Toko tidak order gagal dimuat. ${ao.error ?? ""}`.trim() };
        if (alasan.status !== "siap") return { status: "galat", error: `Daftar alasan gagal dimuat. ${alasan.error ?? ""}`.trim() };
        return { status: "siap", data: { rows: ao.data!, reasons: alasan.data!, lama: dariSalinan(alamatRute(salesCode, principle, tanggal)) } };
    }, [tanggal, principle, salesCode]);
    const [load, muatUlang] = useLoad(loader);
    const data = load.data;

    // Isian per toko + alasan yang sudah tersimpan sesi ini; keduanya kembali ke data server saat data dimuat ulang.
    // Semua pembaruan lewat setter fungsional dari state TERBARU (bukan `sesi` hasil render): simpan toko A yang selesai sesudah await
    // tidak boleh membuang ketikan toko B yang diisi selama menunggu.
    const [isian, setIsian] = useState<Isian>({ ubah: {}, simpan: {} });
    const kunciDaftar = `${salesCode}|${principle}|${tanggal}`;
    const sesi = useMemo(() => dasar(isian, data, kunciDaftar), [data, isian, kunciDaftar]);
    // Penolakan "toko tidak lagi di rute" per daftar — barisnya hilang saat dimuat ulang, kalimatnya tidak.
    const [ditolak, setDitolak] = useState<{ kunci: string; daftar: { nama: string; pesan: string }[] }>({ kunci: "", daftar: [] });
    const ditolakIni = ditolak.kunci === kunciDaftar ? ditolak.daftar : [];
    const [menyimpan, setMenyimpan] = useState<string | null>(null);
    const [galat, setGalat] = useState<Record<string, string>>({});

    const tersimpan = (r: AoRow): Alasan => tersimpanDi(sesi, r);
    const nilai = (r: AoRow): Alasan => sesi.ubah[r.custCode] ?? tersimpan(r);
    const berubah = (r: AoRow) => { const a = nilai(r), b = tersimpan(r); return a.reasonCode !== b.reasonCode || a.note !== b.note; };
    const rows = data?.rows ?? [];
    const nDraf = rows.filter(berubah).length;
    const tanpaAlasan = rows.filter((r) => !tersimpan(r).reasonCode).length;
    useUnsavedGuard(nDraf > 0);

    const ketik = (cust: string, patch: Partial<Alasan>, r: AoRow) => {
        setGalat((g) => ({ ...g, [cust]: "" }));
        setIsian((prev) => {
            const b = dasar(prev, data, kunciDaftar);
            return { ...b, ubah: { ...b.ubah, [cust]: { ...(b.ubah[cust] ?? tersimpanDi(b, r)), ...patch } } };
        });
    };

    async function simpan(r: AoRow) {
        const a = nilai(r);
        if (!a.reasonCode || menyimpan) return;
        setMenyimpan(r.custCode);
        setGalat((g) => ({ ...g, [r.custCode]: "" }));
        try {
            if (data?.lama) {
                // Status tokonya dipastikan dulu ke server: alasan ini akan menimpa hasil ORDER yang tercatat sesudah daftar disimpan.
                const alamat = alamatRute(salesCode, principle, tanggal);
                const segar = await bacaFk(alamat, (d) => keBarisRute(d.rows, principle));
                if (segar.status !== "siap" || dariSalinan(alamat)) throw new Error("Server belum menjawab. Isian Anda tetap di layar; coba lagi saat sinyal membaik.");
                if (segar.data!.some((x) => x.custCode === r.custCode && x.status !== "not_order")) throw new Error("Hasil kunjungan toko ini sudah berubah. Muat ulang daftarnya.");
            }
            await kirimFk("/api/form-kontrol/ao-control", {
                salesCode: r.salesCode,
                custCode: r.custCode,
                principle,
                date: tanggal,
                status: "not_order",
                noOrderReasonCode: a.reasonCode,
                noOrderNote: a.note,
            }, { ulangAman: true });
            setIsian((prev) => {
                const b = dasar(prev, data, kunciDaftar);
                const ubah = { ...b.ubah };
                // Isian toko ini yang diubah lagi selama menunggu tetap jadi draf; yang sama dengan kiriman dibersihkan.
                const kini = ubah[r.custCode];
                if (kini && kini.reasonCode === a.reasonCode && kini.note === a.note) delete ubah[r.custCode];
                return { ...b, ubah, simpan: { ...b.simpan, [r.custCode]: a } };
            });
        } catch (e) {
            setGalat((g) => ({ ...g, [r.custCode]: `Alasan belum tersimpan. ${e instanceof Error ? e.message : ""}`.trim() }));
            // FK-MSM3: toko tidak lagi di rute tanggal ini (409 berkode) → daftar dimuat ulang dari server; kalimatnya bertahan di strip tab.
            if (ditolakBukanRute(e)) {
                const pesan = e.message;
                setDitolak((d) => ({ kunci: kunciDaftar, daftar: [...(d.kunci === kunciDaftar ? d.daftar : []).filter((x) => x.nama !== r.custName),
                    { nama: r.custName, pesan }] }));
                muatUlang();
            }
        } finally {
            setMenyimpan(null);
        }
    }

    let isi: ReactNode;
    if (!salesCode && tim !== null && tim.length === 0) {
        isi = <EmptyState title="Belum ada salesman di tim Anda" message="Salesman muncul sesudah Admin Sales mengisi SPV/SM mereka di tab Struktur Tim." />;
    } else if (tanpaJks) {
        isi = <EmptyState title={tanpaJks.title} message={tanpaJks.message} />;
    } else if (!salesCode) {
        isi = tim === null ? <EmptyState title="Isi kode salesman" message="Toko tidak order tampil per salesman." />
            : <EmptyState title="Pilih salesman tim Anda" message="Toko tidak order tampil per salesman." />;
    } else if (!principle) {
        isi = <EmptyState title="Pilih principal" message={`JKS yang Anda pegang berisi ${daftarPrincipal.length} principal. Toko tidak order tampil per principal.`} />;
    } else if (load.status === "galat" && rows.length === 0) {
        isi = <ErrorState title="Data gagal dimuat" message={`${load.error} Daftarnya belum tentu kosong.`} onRetry={muatUlang} />;
    } else if (!data) {
        isi = <Skeleton rows={4} label="Memuat toko tidak order" />;
    } else if (rows.length === 0) {
        isi = <EmptyState title="Tidak ada toko berstatus tidak order" message={`Belum ada toko ${principle} yang dicatat tidak order untuk ${tanggalPanjang(tanggal)}.`} />;
    } else {
        isi = (
            <div className={load.status === "memuat" ? "fi-busy grid gap-4" : "grid gap-4"} aria-busy={load.status === "memuat" || undefined}>
                {load.status === "galat" && (
                    <MessageStrip tone="neg" title="Gagal memuat ulang.">
                        {load.error} Yang tampil adalah hasil sebelumnya.{" "}
                        <button type="button" className="fi-btn fi-btn--tertiary" onClick={muatUlang}>Coba lagi</button>
                    </MessageStrip>
                )}
                {tanpaAlasan > 0 && <MessageStrip tone="warn" title={`${tanpaAlasan} toko belum punya alasan tersimpan.`}>Setiap toko tidak order wajib diisi alasannya.</MessageStrip>}
                <Section title="Toko tidak order" subtitle={`${rows.length} toko`}>
                    <ul aria-label="Toko tidak order" style={{ listStyle: "none", padding: 0 }}>
                        {rows.map((r) => {
                            const a = nilai(r);
                            const draf = berubah(r);
                            const ada = Boolean(tersimpan(r).reasonCode);
                            return (
                                <li key={r.custCode} className="fi-sect-in" style={{ borderBottom: "1px solid var(--line)" }} aria-label={r.custName}>
                                    <div className="flex flex-wrap items-start justify-between gap-2">
                                        <div className="min-w-0">
                                            <b className="fi-title-3" style={{ overflowWrap: "anywhere" }}><Nama tanpaKode>{r.custName}</Nama></b>
                                            <span className="fi-sub fi-mono">{r.custCode}</span>
                                        </div>
                                        {draf ? <StatusBadge tone="warn">Belum disimpan</StatusBadge>
                                            : ada ? <StatusBadge tone="pos">Alasan tersimpan</StatusBadge>
                                                : <StatusBadge tone="neg">Belum ada alasan</StatusBadge>}
                                    </div>
                                    <FormField label="Alasan tidak order" required error={!a.reasonCode ? "Pilih alasan" : undefined}>
                                        {(f) => (
                                            <select {...f} className="fi-input" value={a.reasonCode} onChange={(e) => ketik(r.custCode, { reasonCode: e.target.value }, r)}>
                                                <option value="">Pilih alasan</option>
                                                {/* Owner 9 Okt: Toko tutup hanya lewat Kunjungan (foto bukti wajib); baris yang sudah R15 tetap terbaca. */}
                                                {data.reasons.map((x) => {
                                                    const lewatKunjungan = x.reasonCode === TOKO_TUTUP_CODE && a.reasonCode !== TOKO_TUTUP_CODE;
                                                    return <option key={x.reasonCode} value={x.reasonCode} disabled={lewatKunjungan}>
                                                        {x.reasonCode} · {x.label}{lewatKunjungan ? " (lewat Kunjungan)" : ""}</option>;
                                                })}
                                            </select>
                                        )}
                                    </FormField>
                                    <FormField label="Catatan">
                                        {(f) => <input {...f} className="fi-input" value={a.note} placeholder="opsional" onChange={(e) => ketik(r.custCode, { note: e.target.value }, r)} />}
                                    </FormField>
                                    {galat[r.custCode] && <p className="fi-msg" role="alert">{galat[r.custCode]}</p>}
                                    <div className="fi-btnrow">
                                        <Button variant={draf ? "primary" : "secondary"} icon={<Save className="fi-icon" aria-hidden />} busy={menyimpan === r.custCode}
                                            disabled={Boolean(tanpaIzin) || !a.reasonCode || (menyimpan !== null && menyimpan !== r.custCode)}
                                            disabledReason={tanpaIzin ?? (!a.reasonCode ? "Pilih alasan dulu" : "Tunggu alasan toko lain selesai disimpan")}
                                            onClick={() => void simpan(r)}>Simpan alasan</Button>
                                    </div>
                                    {(tanpaIzin || (menyimpan !== null && menyimpan !== r.custCode)) && <p className="fi-small fi-why">{tanpaIzin ?? "Tunggu alasan toko lain selesai disimpan."}</p>}
                                </li>
                            );
                        })}
                    </ul>
                </Section>
            </div>
        );
    }

    return (
        <section aria-labelledby={judulId} className="grid gap-4">
            <div className="grid gap-1">
                <h2 id={judulId} className="fi-title-2" tabIndex={-1}>Toko tidak order</h2>
                <p className="fi-small fi-muted flex flex-wrap items-center gap-x-3">
                    <CalendarDays className="fi-icon" aria-hidden /><span>{tanggalPanjang(tanggal)} · WITA</span>
                    {salesCode && <span><span className="fi-mono">{salesCode}</span>{principle ? ` · ${principle}` : ""}</span>}
                </p>
                <p className="fi-small fi-muted">Setiap toko tidak order wajib diisi alasannya.</p>
            </div>
            <div className="fi-formgrid">
                {daftarPrincipal.length > 1 && (
                    <FormField label="Principal">
                        {(a) => (
                            <select {...a} className="fi-input" value={principle} onChange={(e) => setPrinciple(e.target.value)}>
                                {!principle && <option value="">Pilih principal</option>}
                                {daftarPrincipal.map((p) => <option key={p} value={p}>{p}</option>)}
                            </select>
                        )}
                    </FormField>
                )}
                {!salesman && tim === null && (
                    <FormField label="Kode salesman">
                        {(a) => <input {...a} className="fi-input fi-mono" value={kodeIsian} placeholder="mis. S01" onChange={(e) => setKodeIsian(e.target.value)} />}
                    </FormField>
                )}
                {!salesman && tim !== null && tim.length > 0 && (
                    <FormField label="Salesman tim">
                        {(a) => (
                            <select {...a} className="fi-input" value={kodeIsian} onChange={(e) => setKodeIsian(e.target.value)}>
                                <option value="">Pilih salesman</option>
                                {tim.map((c) => <option key={c} value={c}>{c}</option>)}
                            </select>
                        )}
                    </FormField>
                )}
                {!salesman && (
                    <FormField label="Tanggal">
                        {(a) => <input {...a} type="date" className="fi-input" value={tanggalPilih} onChange={(e) => { if (e.target.value) setTanggalPilih(e.target.value); }} />}
                    </FormField>
                )}
                {salesCode && principle && (
                    <div className="flex items-end">
                        <Button icon={<RefreshCw className="fi-icon" aria-hidden />} onClick={muatUlang} busy={load.status === "memuat" && Boolean(data)}>Muat ulang</Button>
                    </div>
                )}
            </div>
            {salesman && beku.berganti && (
                <MessageStrip tone="warn" title="Tanggal sudah berganti.">
                    Toko dan isian di layar masih untuk {tanggalPanjang(tanggal)}. Tidak ada yang dibuang.{" "}
                    <button type="button" className="fi-btn fi-btn--tertiary" onClick={beku.pakaiHariBaru}>Muat {tanggalPanjang(beku.hariBaru)}</button>
                </MessageStrip>
            )}
            {ditolakIni.length > 0 && (
                <MessageStrip tone="warn" title={`Alasan ${ditolakIni.length} toko tidak tersimpan.`}
                    onClose={() => { setDitolak({ kunci: "", daftar: [] }); document.getElementById(judulId)?.focus(); }}>
                    {ditolakIni.map((x) => <span key={x.nama} className="block">{x.nama}: {x.pesan}</span>)}
                </MessageStrip>
            )}
            {nDraf > 0 && <p className="fi-draft" role="status">{nDraf} alasan belum disimpan.</p>}
            {isi}
            {/* Owner 8 Okt (#132): "Toko tutup" kini kode R15 sendiri; foto buktinya diambil di wizard Kunjungan (check-out), bukan di daftar ini. */}
            <p className="fi-small fi-subtle">Toko tutup (R15): selesaikan lewat Kunjungan tokonya, dengan foto bukti toko tutup.</p>
        </section>
    );
}
