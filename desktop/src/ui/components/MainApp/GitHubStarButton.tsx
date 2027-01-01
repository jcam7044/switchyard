// SPDX-FileCopyrightText: Copyright (c) 2026 Jason Cameron
// SPDX-License-Identifier: Apache-2.0

import { Button } from '@nvidia/foundations-react-core'
import { Star } from '@/ui/components/icons'
import { REPOSITORY_URL } from '@/shared/constants/release'

/** Opens Switchyard's GitHub page in the browser, where a signed-in user can star it. */
export function GitHubStarButton() {
    return (
        <Button
            type="button"
            kind="tertiary"
            size="small"
            className="cursor-pointer"
            title="Open Switchyard on GitHub to give it a star"
            onClick={() => void window.windowApi.window.openExternal(REPOSITORY_URL)}
        >
            <Star style={{ fontSize: 14 }} />
            Star on GitHub
        </Button>
    )
}
