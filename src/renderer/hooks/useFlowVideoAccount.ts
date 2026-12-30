import { useCallback, useEffect, useRef, useState } from 'react'
import { resolveAccountFlowVideoModels, type FlowProviderModelOption } from '../../shared/flowVideo'
import {
  EMPTY_FLOW_VIDEO_ACCOUNT,
  type FlowVideoAccountState,
} from '../components/atlasPreview/flowVideoSelection'
import { getAtlasApi } from '../lib/api'

function errorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error)
  return raw.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '').trim()
}

export function useFlowVideoAccount(): {
  account: FlowVideoAccountState
  imageModels: FlowProviderModelOption[]
  refresh: (forceRefresh?: boolean) => Promise<FlowVideoAccountState>
} {
  const [account, setAccount] = useState<FlowVideoAccountState>({
    ...EMPTY_FLOW_VIDEO_ACCOUNT,
    loading: true,
  })
  const [imageModels, setImageModels] = useState<FlowProviderModelOption[]>([])
  const seqRef = useRef(0)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const refresh = useCallback(async (forceRefresh = false): Promise<FlowVideoAccountState> => {
    const seq = ++seqRef.current
    setAccount((prev) => ({ ...prev, loading: true, error: null }))
    try {
      const caps = await getAtlasApi().flowVideo?.getCapabilities?.(
        undefined,
        forceRefresh ? { forceRefresh: true } : undefined,
      )
      const resolved = resolveAccountFlowVideoModels(caps)
      const next: FlowVideoAccountState = {
        ...resolved,
        loading: false,
        error: null,
      }
      if (mountedRef.current && seq === seqRef.current) {
        if (Array.isArray(caps?.image?.models)) setImageModels(caps.image.models)
        setAccount(next)
      }
      return next
    } catch (error) {
      const message =
        errorMessage(error) || 'Não foi possível consultar os modelos da sua conta Google Flow.'
      const next: FlowVideoAccountState = {
        ...EMPTY_FLOW_VIDEO_ACCOUNT,
        loading: false,
        error: message,
      }
      if (mountedRef.current && seq === seqRef.current) {
        setAccount((prev) => ({
          ...prev,
          loading: false,
          error: message,
        }))
      }
      return next
    }
  }, [])

  useEffect(() => {
    void refresh(false)
  }, [refresh])

  return { account, imageModels, refresh }
}
