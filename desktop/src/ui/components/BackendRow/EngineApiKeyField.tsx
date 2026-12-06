// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useState } from 'react'
import { Button, Flex, FormField, Text, TextInput } from '@nvidia/foundations-react-core'
import getErrorString from '@/shared/utils/get-error-string'

/**
 * The API key this machine's own engine server requires. The key is written to
 * a local file and added only to requests sent to this machine's server; the
 * renderer never reads it back, only whether one is saved.
 */
export function EngineApiKeyField({ engine }: { engine: string }) {
    const [saved, setSaved] = useState<boolean>()
    const [key, setKey] = useState('')
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')

    useEffect(() => {
        let live = true
        window.windowApi.engineApiKey
            .isSet(engine)
            .then(isSet => {
                if (live) setSaved(isSet)
            })
            .catch((cause: unknown) => {
                if (live) setError(getErrorString(cause))
            })
        return () => {
            live = false
        }
    }, [engine])

    async function run(action: () => Promise<void>, nowSaved: boolean): Promise<void> {
        setBusy(true)
        setError('')
        try {
            await action()
            setSaved(nowSaved)
            setKey('')
        } catch (cause) {
            setError(getErrorString(cause))
        } finally {
            setBusy(false)
        }
    }

    const help =
        saved === undefined
            ? 'Checking for a saved key…'
            : saved
              ? 'A key is saved. It is sent only to this machine’s server, never to other devices.'
              : 'No key saved. Add one if your server requires an API key.'

    return (
        <FormField slotLabel="Server API key" slotHelp={help}>
            <Flex gap="2" align="center">
                <TextInput
                    size="small"
                    type="password"
                    aria-label="Server API key"
                    placeholder={saved ? 'Enter a new key to replace it' : 'API key'}
                    autoComplete="off"
                    value={key}
                    onValueChange={setKey}
                    disabled={busy}
                />
                <Button
                    kind="primary"
                    color="brand"
                    size="small"
                    disabled={busy || key.trim() === ''}
                    onClick={() =>
                        void run(() => window.windowApi.engineApiKey.save(engine, key), true)
                    }
                >
                    Save key
                </Button>
                <Button
                    kind="secondary"
                    size="small"
                    disabled={busy || !saved}
                    onClick={() =>
                        void run(() => window.windowApi.engineApiKey.clear(engine), false)
                    }
                >
                    Remove
                </Button>
            </Flex>
            {error && (
                <Text kind="body/regular/sm" role="alert">
                    {error}
                </Text>
            )}
        </FormField>
    )
}
