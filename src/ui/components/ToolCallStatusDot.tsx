import * as React from 'react'
import { Box } from '@mui/material'
import ArrowForwardIcon from '@mui/icons-material/ArrowForward'
import CheckIcon from '@mui/icons-material/Check'
import CloseIcon from '@mui/icons-material/Close'
import PauseIcon from '@mui/icons-material/Pause'
import { toolCallPhase, toolPhaseVisual, type ToolCallPhase, type ToolPhaseVisual } from '../../domain/toolCallState'

// 状态圆：淡色底 + 同色系深一档的符号，没有描边，也不给整块区域铺亮色。
// 观感全部取自 toolCallState 的唯一表，这里只把符号声明翻译成图标。
const PHASE_GLYPHS: Record<ToolPhaseVisual['glyph'], React.ReactNode> = {
  check: <CheckIcon sx={{ fontSize: 14 }} />,
  cross: <CloseIcon sx={{ fontSize: 14 }} />,
  pause: <PauseIcon sx={{ fontSize: 13 }} />,
  arrow: <ArrowForwardIcon sx={{ fontSize: 13 }} />,
  dot: <Box sx={{ width: 6, height: 6, borderRadius: '50%', bgcolor: 'currentColor' }} />,
}

export function ToolCallStatusDot(props: { part: any }) {
  const phase: ToolCallPhase = toolCallPhase(props.part)
  const visual = toolPhaseVisual(phase)

  return (
    <Box
      role="img"
      aria-label={visual.label}
      data-tool-phase={phase}
      sx={{
        width: 20,
        height: 20,
        flexShrink: 0,
        borderRadius: '50%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        bgcolor: visual.bgcolor,
        color: visual.color,
      }}
    >
      {PHASE_GLYPHS[visual.glyph]}
    </Box>
  )
}
