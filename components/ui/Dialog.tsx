/*
 * Tujuan: Primitive modal native yang memberi focus trap, Escape, backdrop, dan focus restoration konsisten.
 * Caller: Overlay dashboard seperti CameraCapture, Payments, API Wrapper, dan workflow operasional lain.
 * Dependensi: React hooks dan elemen HTML `<dialog>` native.
 * Main Functions: `Dialog`.
 * Side Effects: Memanggil `showModal()`/`close()` pada DOM dan meneruskan permintaan tutup ke caller.
 */

"use client";

import { useEffect, useRef, type MouseEvent, type ReactNode } from "react";

type DialogProps = {
    open: boolean;
    onClose: () => void;
    labelledBy: string;
    describedBy?: string;
    children: ReactNode;
    className?: string;
    closeOnBackdrop?: boolean;
};

/** Dialog yang sedang terbuka, dari yang paling bawah. */
const tumpukan: HTMLDialogElement[] = [];
/** Buka lagi dialog yang ditutup paksa browser, lalu angkat kembali yang tadinya di atasnya supaya tidak tertutup. */
function bukaLagi(dialog: HTMLDialogElement) {
    for (const d of tumpukan.slice(tumpukan.indexOf(dialog))) { if (d.open) d.close(); d.showModal(); }
}

export default function Dialog({
    open,
    onClose,
    labelledBy,
    describedBy,
    children,
    className = "",
    closeOnBackdrop = false,
}: DialogProps) {
    const dialogRef = useRef<HTMLDialogElement>(null);
    const openRef = useRef(open);

    useEffect(() => {
        openRef.current = open;
        const dialog = dialogRef.current;
        if (!dialog) return;

        if (open && !dialog.open) dialog.showModal();
        if (!open && dialog.open) dialog.close();
        if (open) tumpukan.push(dialog);

        return () => {
            if (open) tumpukan.splice(tumpukan.indexOf(dialog), 1);
            if (dialog.open) dialog.close();
        };
    }, [open]);

    const handleBackdropClick = (event: MouseEvent<HTMLDialogElement>) => {
        if (closeOnBackdrop && event.target === event.currentTarget) onClose();
    };

    return (
        <dialog
            ref={dialogRef}
            aria-labelledby={labelledBy}
            aria-describedby={describedBy}
            onCancel={(event) => {
                event.preventDefault();
                onClose();
            }}
            // Escape kedua tanpa aktivasi pengguna tidak bisa dibatalkan di Chromium dan menutup dialog walau
            // pemanggil menahannya (mis. sedang mengirim). Buka lagi selama prop `open` masih true.
            onClose={() => {
                const dialog = dialogRef.current;
                if (openRef.current && dialog?.isConnected && !dialog.open) bukaLagi(dialog);
            }}
            onClick={handleBackdropClick}
            className={`m-auto max-h-[calc(100dvh-2rem)] max-w-[calc(100vw-2rem)] p-0 text-left backdrop:bg-black/75 backdrop:backdrop-blur-sm ${className}`}
        >
            {children}
        </dialog>
    );
}
