import {
  Box,
  FormHelperText,
  InputLabel,
  ListSubheader,
  MenuItem,
  Select,
  TextField,
  Typography,
} from '@mui/material'
import { useLockFn } from 'ahooks'
import { nanoid } from 'nanoid'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { BaseDialog } from '@/components/base'
import { showNotice } from '@/services/notice-service'

import {
  isLandingTemplate,
  LANDING_PROTOCOLS,
  landingPositionOf,
  landingTemplate,
  landingTypeOf,
  parseLandingParams,
  withLandingType,
  type LandingOutbounds,
  type LandingPosition,
  type LandingProxy,
} from './landing-proxy-model'

interface Props {
  /** `null` creates a new landing proxy. */
  item: LandingProxy | null
  outbounds: LandingOutbounds
  /** Names a landing proxy may not take. */
  takenNames: ReadonlySet<string>
  onClose: () => void
  onSubmit: (item: LandingProxy) => Promise<void>
}

const Field = ({
  label,
  hint,
  children,
}: {
  label: ReactNode
  hint?: ReactNode
  children: ReactNode
}) => (
  <Box sx={{ mb: 1.5 }}>
    <InputLabel sx={{ mb: 0.5, fontSize: 14, color: 'text.primary' }}>
      {label}
    </InputLabel>
    {children}
    {hint && <FormHelperText sx={{ mx: 0 }}>{hint}</FormHelperText>}
  </Box>
)

export const LandingProxyEditor = ({
  item,
  outbounds,
  takenNames,
  onClose,
  onSubmit,
}: Props) => {
  const { t } = useTranslation()
  const [name, setName] = useState(item?.name ?? '')
  const [relay, setRelay] = useState(item?.relay ?? '')
  const [position, setPosition] = useState<LandingPosition>(() =>
    item ? landingPositionOf(item) : 'last',
  )
  const [positionAfter, setPositionAfter] = useState(item?.position_after ?? '')
  const [params, setParams] = useState(
    () => item?.params ?? landingTemplate(LANDING_PROTOCOLS[0]),
  )
  const [protocol, setProtocol] = useState(
    () => landingTypeOf(params) ?? LANDING_PROTOCOLS[0],
  )
  const [saving, setSaving] = useState(false)

  const protocols = (LANDING_PROTOCOLS as readonly string[]).includes(protocol)
    ? LANDING_PROTOCOLS
    : [protocol, ...LANDING_PROTOCOLS]
  const knownNodes = new Set(outbounds.nodes)
  const knownOutbounds = new Set([...outbounds.groups, ...outbounds.nodes])

  const onProtocolChange = (next: string) => {
    setProtocol(next)
    setParams((current) =>
      isLandingTemplate(current)
        ? landingTemplate(next)
        : withLandingType(current, next),
    )
  }

  const onParamsChange = (next: string) => {
    setParams(next)
    const type = landingTypeOf(next)
    if (type) setProtocol(type)
  }

  const handleSave = useLockFn(async () => {
    const trimmedName = name.trim()
    const error = !trimmedName
      ? 'proxies.landing.errors.nameRequired'
      : takenNames.has(trimmedName)
        ? 'proxies.landing.errors.nameDuplicate'
        : !relay
          ? 'proxies.landing.errors.relayRequired'
          : position === 'after' && !positionAfter
            ? 'proxies.landing.errors.positionTargetRequired'
            : !parseLandingParams(params)
              ? 'proxies.landing.errors.paramsInvalid'
              : undefined
    if (error) {
      showNotice.error(error)
      return
    }

    setSaving(true)
    try {
      await onSubmit({
        uid: item?.uid || nanoid(),
        name: trimmedName,
        relay,
        position,
        position_after: position === 'after' ? positionAfter : null,
        params,
      })
      onClose()
    } catch (err) {
      showNotice.error('proxies.landing.errors.saveFailed', err)
    } finally {
      setSaving(false)
    }
  })

  const renderOutboundOptions = (withGroups: boolean) => [
    ...(withGroups && outbounds.groups.length
      ? [
          <ListSubheader key="groups-header">
            {t('proxies.landing.editor.relayGroups')}
          </ListSubheader>,
          ...outbounds.groups.map((group) => (
            <MenuItem key={`group:${group}`} value={group}>
              {group}
            </MenuItem>
          )),
        ]
      : []),
    ...(outbounds.nodes.length
      ? [
          <ListSubheader key="nodes-header">
            {t('proxies.landing.editor.relayNodes')}
          </ListSubheader>,
          ...outbounds.nodes.map((node) => (
            <MenuItem key={`node:${node}`} value={node}>
              {node}
            </MenuItem>
          )),
        ]
      : []),
  ]

  const renderMissing = (value: string, known: ReadonlySet<string>) =>
    value && !known.has(value) ? (
      <MenuItem value={value} disabled>
        {t('proxies.landing.editor.unavailable', { name: value })}
      </MenuItem>
    ) : null

  return (
    <BaseDialog
      open
      title={
        item
          ? t('proxies.landing.editor.editTitle')
          : t('proxies.landing.editor.createTitle')
      }
      contentSx={{ width: { xs: 340, sm: 520 }, maxHeight: '75vh' }}
      okBtn={t('shared.actions.save')}
      cancelBtn={t('shared.actions.cancel')}
      loading={saving}
      onOk={handleSave}
      onCancel={onClose}
      onClose={onClose}
    >
      <Box sx={{ display: 'flex', gap: 1.5, pt: 0.5 }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Field label={t('proxies.landing.editor.name')}>
            <TextField
              fullWidth
              size="small"
              autoComplete="off"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </Field>
        </Box>
        <Box sx={{ width: 160 }}>
          <Field label={t('proxies.landing.editor.protocol')}>
            <Select
              fullWidth
              size="small"
              value={protocol}
              onChange={(event) => onProtocolChange(event.target.value)}
            >
              {protocols.map((value) => (
                <MenuItem key={value} value={value}>
                  {value}
                </MenuItem>
              ))}
            </Select>
          </Field>
        </Box>
      </Box>

      <Field
        label={t('proxies.landing.editor.relay')}
        hint={t('proxies.landing.editor.relayHint')}
      >
        <Select
          fullWidth
          size="small"
          displayEmpty
          value={relay}
          onChange={(event) => setRelay(event.target.value)}
          renderValue={(value) =>
            value || (
              <Typography component="span" color="text.disabled">
                {t('proxies.landing.editor.relayPlaceholder')}
              </Typography>
            )
          }
          MenuProps={{ slotProps: { paper: { sx: { maxHeight: 360 } } } }}
        >
          {renderMissing(relay, knownOutbounds)}
          {renderOutboundOptions(true)}
        </Select>
      </Field>

      <Field
        label={t('proxies.landing.editor.position')}
        hint={t('proxies.landing.editor.positionHint')}
      >
        <Box sx={{ display: 'flex', gap: 1.5 }}>
          <Select
            size="small"
            sx={{ width: 200 }}
            value={position}
            onChange={(event) =>
              setPosition(event.target.value as LandingPosition)
            }
          >
            <MenuItem value="last">
              {t('proxies.landing.editor.positions.last')}
            </MenuItem>
            <MenuItem value="first">
              {t('proxies.landing.editor.positions.first')}
            </MenuItem>
            <MenuItem value="after">
              {t('proxies.landing.editor.positions.after')}
            </MenuItem>
          </Select>
          {position === 'after' && (
            <Select
              size="small"
              sx={{ flex: 1, minWidth: 0 }}
              displayEmpty
              value={positionAfter}
              onChange={(event) => setPositionAfter(event.target.value)}
              renderValue={(value) =>
                value || (
                  <Typography component="span" color="text.disabled">
                    {t('proxies.landing.editor.positionTarget')}
                  </Typography>
                )
              }
              MenuProps={{ slotProps: { paper: { sx: { maxHeight: 360 } } } }}
            >
              {renderMissing(positionAfter, knownNodes)}
              {renderOutboundOptions(false)}
            </Select>
          )}
        </Box>
      </Field>

      <Field
        label={t('proxies.landing.editor.params')}
        hint={t('proxies.landing.editor.paramsHint')}
      >
        <TextField
          fullWidth
          multiline
          minRows={7}
          maxRows={14}
          autoComplete="off"
          spellCheck={false}
          value={params}
          onChange={(event) => onParamsChange(event.target.value)}
          slotProps={{
            input: {
              sx: { fontFamily: 'monospace', fontSize: 13, lineHeight: 1.6 },
            },
          }}
        />
      </Field>
    </BaseDialog>
  )
}
