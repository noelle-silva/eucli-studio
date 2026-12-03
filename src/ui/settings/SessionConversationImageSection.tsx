import * as React from 'react'
import { Box, Button, FormControlLabel, InputAdornment, Stack, Switch, TextField, Typography } from '@mui/material'
import RefreshIcon from '@mui/icons-material/Refresh'
import RestartAltIcon from '@mui/icons-material/RestartAlt'
import SaveIcon from '@mui/icons-material/Save'
import ImageIcon from '@mui/icons-material/Image'
import { CONVERSATION_IMAGE_LIMITS } from '../../controller/conversationImageConfig'
import { useEvent } from '../hooks/useEvent'
import { SettingsHeading, SettingsPill, SettingsSection, SettingsSurface } from './SettingsSurfaces'

// SessionConversationImageSection 是「会话设置 - 会话图片」分区：
// 只作用于发往模型的请求体，不改变聊天展示；配置事实与校验都在业务端。
export function SessionConversationImageSection(props: { controller: any; loading: boolean; conversationImageConfig: any }) {
  const { controller, loading, conversationImageConfig } = props
  const box = conversationImageConfig && typeof conversationImageConfig === 'object' ? conversationImageConfig : {}
  const draft = box.draft && typeof box.draft === 'object' ? box.draft : {}
  const busy = loading || !!box.loading || !!box.saving
  const multiVersionEnabled = draft.multiVersionEnabled !== false
  const originalBudgetEnabled = multiVersionEnabled && draft.originalBudgetEnabled !== false
  const historyBudgetEnabled = multiVersionEnabled && draft.historyBudgetEnabled !== false

  React.useEffect(() => {
    controller.actions.refreshConversationImageConfig?.(false)
  }, [controller])

  const refresh = useEvent(() => controller.actions.refreshConversationImageConfig?.(true))
  const save = useEvent(() => controller.actions.saveConversationImageConfig?.())
  const reset = useEvent(() => controller.actions.resetConversationImageConfigDraftToDefaults?.())
  const setDraft = useEvent((field: string, next: any) => controller.actions.setConversationImageConfigDraft?.(field, next))

  return (
    <SettingsSurface>
      <Stack spacing={1.5}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ xs: 'stretch', sm: 'center' }}>
          <Stack direction="row" spacing={1.25} alignItems="center" sx={{ minWidth: 0, flex: 1 }}>
            <Box sx={{ width: 42, height: 42, borderRadius: 2, bgcolor: 'rgba(46,125,50,.10)', color: 'success.main', display: 'grid', placeItems: 'center' }}>
              <ImageIcon fontSize="small" />
            </Box>
            <SettingsHeading title="会话图片" description="配置发往模型的图片发送策略：存图保留小副本，只作用于请求体，不改变聊天展示。" descriptionVariant="body2" />
          </Stack>

          <Stack direction="row" spacing={1} justifyContent="flex-end">
            <Button startIcon={<RefreshIcon />} variant="text" onClick={refresh} disabled={busy}>
              {box.loading ? '刷新中…' : '刷新'}
            </Button>
            <Button startIcon={<RestartAltIcon />} variant="text" color="inherit" onClick={reset} disabled={busy}>
              默认值
            </Button>
            <Button startIcon={<SaveIcon />} variant="contained" onClick={save} disabled={busy}>
              {box.saving ? '保存中…' : '保存'}
            </Button>
          </Stack>
        </Stack>

        <Stack spacing={1.25}>
          <SettingsSection>
            <FormControlLabel
              sx={{ m: 0, width: '100%', alignItems: 'flex-start' }}
              control={<Switch size="small" checked={multiVersionEnabled} onChange={(event) => setDraft('multiVersionEnabled', event.target.checked)} />}
              label={
                <Stack spacing={0.25} sx={{ minWidth: 0 }}>
                  <Stack direction="row" spacing={0.75} alignItems="center" sx={{ flexWrap: 'wrap' }}>
                    <Typography sx={{ fontWeight: 900 }}>多版本存图</Typography>
                    <SettingsPill tone="info">默认开启</SettingsPill>
                  </Stack>
                  <Typography variant="caption" color="text.secondary">存图时保留原图，另存一张压缩小副本；聊天展示用原图，发模型默认用小副本。</Typography>
                </Stack>
              }
            />
          </SettingsSection>

          <SettingsSection>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.25} alignItems={{ xs: 'stretch', sm: 'flex-start' }}>
              <Box sx={{ minWidth: 0, flex: 1 }}>
                <FormControlLabel
                  sx={{ m: 0, width: '100%', alignItems: 'flex-start' }}
                  control={<Switch size="small" checked={originalBudgetEnabled} disabled={!multiVersionEnabled} onChange={(event) => setDraft('originalBudgetEnabled', event.target.checked)} />}
                  label={
                    <Stack spacing={0.25} sx={{ minWidth: 0 }}>
                      <Stack direction="row" spacing={0.75} alignItems="center" sx={{ flexWrap: 'wrap' }}>
                        <Typography sx={{ fontWeight: 900 }}>原图预算</Typography>
                        <SettingsPill tone="info">默认开启</SettingsPill>
                      </Stack>
                      <Typography variant="caption" color="text.secondary">最近的若干张图片以原图形式发送给模型；依赖多版本存图开启。</Typography>
                    </Stack>
                  }
                />
              </Box>
              <TextField
                size="small"
                label="张"
                type="number"
                value={String(draft.originalBudgetCount ?? '')}
                onChange={(event) => setDraft('originalBudgetCount', event.target.value)}
                inputProps={{ min: CONVERSATION_IMAGE_LIMITS.originalBudget.min, max: CONVERSATION_IMAGE_LIMITS.originalBudget.max, step: 1 }}
                InputProps={{ endAdornment: <InputAdornment position="end">张</InputAdornment> }}
                disabled={busy || !originalBudgetEnabled}
                sx={{ width: { xs: '100%', sm: 180 } }}
              />
            </Stack>
          </SettingsSection>

          <SettingsSection>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.25} alignItems={{ xs: 'stretch', sm: 'flex-start' }}>
              <Box sx={{ minWidth: 0, flex: 1 }}>
                <FormControlLabel
                  sx={{ m: 0, width: '100%', alignItems: 'flex-start' }}
                  control={<Switch size="small" checked={historyBudgetEnabled} disabled={!multiVersionEnabled} onChange={(event) => setDraft('historyBudgetEnabled', event.target.checked)} />}
                  label={
                    <Stack spacing={0.25} sx={{ minWidth: 0 }}>
                      <Stack direction="row" spacing={0.75} alignItems="center" sx={{ flexWrap: 'wrap' }}>
                        <Typography sx={{ fontWeight: 900 }}>历史图片预算</Typography>
                        <SettingsPill tone="info">默认开启</SettingsPill>
                      </Stack>
                      <Typography variant="caption" color="text.secondary">发模型只带最近若干张图，超出的用占位文字替代并注明图片 ID；依赖多版本存图开启。</Typography>
                    </Stack>
                  }
                />
              </Box>
              <TextField
                size="small"
                label="张"
                type="number"
                value={String(draft.historyBudgetCount ?? '')}
                onChange={(event) => setDraft('historyBudgetCount', event.target.value)}
                inputProps={{ min: CONVERSATION_IMAGE_LIMITS.historyBudget.min, max: CONVERSATION_IMAGE_LIMITS.historyBudget.max, step: 1 }}
                InputProps={{ endAdornment: <InputAdornment position="end">张</InputAdornment> }}
                disabled={busy || !historyBudgetEnabled}
                sx={{ width: { xs: '100%', sm: 180 } }}
              />
            </Stack>
          </SettingsSection>
        </Stack>

        {box.error ? <Typography variant="body2" color="error">{String(box.error || '')}</Typography> : null}
        {box.saveError ? <Typography variant="body2" color="error">{String(box.saveError || '')}</Typography> : null}
      </Stack>
    </SettingsSurface>
  )
}
