// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

export const APP_DISPLAY_NAME = 'Switchyard'
export const APP_DATA_DIR_NAME = 'Switchyard'
/**
 * Switchyard is based on NVIDIA Personal AI Router. On first launch the
 * Personal AI Router data directory (settings, cluster identity, installed
 * engines) moves here, so a machine set up before the rename keeps its state.
 */
export const APP_PREVIOUS_DATA_DIR_NAME = 'Personal AI Router'
export const APP_EXECUTABLE_NAME = 'Switchyard'
export const APP_ID = 'io.github.jcam7044.switchyard'
export const APP_ORG = 'Switchyard'
export const APP_PREVIOUS_ORG = 'Nvidia Corporation'
export const APP_EXIT_ARGUMENT = '--exit-application'
/**
 * Passed by the OS login item so a launch at sign-in can be told apart from a
 * launch by hand. With it the app starts to the tray with no window; without it
 * the Overview opens as usual.
 */
export const APP_HIDDEN_ARGUMENT = '--hidden'
