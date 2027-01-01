// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

/** Add a model to the end of the list, unless it is blank or already there. */
export function addModel(models: string[], model: string): string[] {
    const name = model.trim()
    return name === '' || models.includes(name) ? models : [...models, name]
}

/** Swap a model with the one before it. */
export function moveModelUp(models: string[], index: number): string[] {
    if (index <= 0 || index >= models.length) return models
    const moved = [...models]
    moved[index - 1] = models[index]
    moved[index] = models[index - 1]
    return moved
}
