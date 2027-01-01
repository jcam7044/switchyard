// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

/**
 * Chart colors on the app's dark surface. They are literal values rather than
 * CSS variables because the share image is drawn outside the page's styles.
 */
export const CHART_INK = {
    page: '#0b0b0b',
    surface: '#191919',
    primary: '#efefef',
    secondary: '#9c9c9c',
    grid: '#303030',
    axis: '#474747'
} as const

/** Checked for color blindness in this order, so do not reorder or cycle them. */
const NODE_COLORS = [
    '#338ced',
    '#e76624',
    '#00a888',
    '#d28e05',
    '#e24d8b',
    '#0aac23',
    '#9887ef',
    '#eb6263'
] as const

export function nodeColor(index: number): string {
    return NODE_COLORS[index] ?? CHART_INK.secondary
}

/** Room around the plot for its axis labels. */
export const CHART_MARGIN = { top: 10, right: 12, bottom: 24, left: 44 } as const
