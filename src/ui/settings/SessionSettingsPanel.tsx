import * as React from 'react'
import { Stack } from '@mui/material'
import { SessionConversationImageSection } from './SessionConversationImageSection'
import { SessionRequestTimeoutSection } from './SessionRequestTimeoutSection'
import { SessionToolAutoAsyncSection } from './SessionToolAutoAsyncSection'

type SessionSettingsPanelProps = {
  controller: any
  loading: boolean
  modelRequestConfig: any
  conversationImageConfig: any
  toolAutoAsyncConfig: any
}

// SessionSettingsPanel 是「设置 → 会话设置」的分类容器：
// 每个分区各持自己的配置与保存入口，本面板只负责把它们按顺序摆开。
export function SessionSettingsPanel(props: SessionSettingsPanelProps) {
  const { controller, loading, modelRequestConfig, conversationImageConfig, toolAutoAsyncConfig } = props
  return (
    <Stack spacing={2}>
      <SessionRequestTimeoutSection controller={controller} loading={loading} modelRequestConfig={modelRequestConfig} />
      <SessionConversationImageSection controller={controller} loading={loading} conversationImageConfig={conversationImageConfig} />
      <SessionToolAutoAsyncSection controller={controller} loading={loading} toolAutoAsyncConfig={toolAutoAsyncConfig} />
    </Stack>
  )
}
