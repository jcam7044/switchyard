// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import { Button, Flex, Stack, Text } from '@nvidia/foundations-react-core'

interface InvitableDeviceRowProps {
    name: string
    detail: string
    disabled: boolean
    onInvite: () => void
}

/** One machine in the Add node list: its name, where it is, and an Invite button. */
export function InvitableDeviceRow({ name, detail, disabled, onInvite }: InvitableDeviceRowProps) {
    return (
        <Flex align="center" justify="between" gap="2" className="py-1">
            <Stack gap="0">
                <Text kind="body/semibold/sm" className="uppercase">
                    {name}
                </Text>
                <Text kind="body/regular/sm" className="text-subtle-color">
                    {detail}
                </Text>
            </Stack>
            <Button
                kind="primary"
                color="brand"
                size="small"
                onClick={onInvite}
                disabled={disabled}
            >
                Invite
            </Button>
        </Flex>
    )
}
