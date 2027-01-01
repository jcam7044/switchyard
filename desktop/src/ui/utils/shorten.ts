// SPDX-FileCopyrightText: Copyright (c) 2026 Jason Cameron
// SPDX-License-Identifier: Apache-2.0

/** Cuts text to a length, ending it with `…`. For SVG text, which cannot cut itself. */
export function shorten(text: string, length: number): string {
    return text.length > length ? `${text.slice(0, length - 1)}…` : text
}
