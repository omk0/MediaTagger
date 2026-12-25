import React, { useState } from 'react'
import { Box, Typography, IconButton, Tooltip } from '@mui/material'
import FolderIcon from '@mui/icons-material/Folder'
import FolderOpenIcon from '@mui/icons-material/FolderOpen'
import ChevronRightIcon from '@mui/icons-material/ChevronRight'
import ExpandMoreIcon from '@mui/icons-material/ExpandMore'
import DriveFileRenameOutlineIcon from '@mui/icons-material/DriveFileRenameOutline'
import DriveFileMoveIcon from '@mui/icons-material/DriveFileMove'
import CalendarMonthIcon from '@mui/icons-material/CalendarMonth'
import CloseIcon from '@mui/icons-material/Close'
import LockIcon from '@mui/icons-material/Lock'
import LockOutlinedIcon from '@mui/icons-material/LockOutlined'
import { FolderNode } from '../api/client'
import { folderKey, isInside } from '../utils/library'

interface RowProps {
  name: string
  title?: string
  icon?: React.ReactElement
  depth?: number
  selected?: boolean
  /** A folder that cannot be opened now; it can still be taken out of the library. */
  disabled?: boolean
  /** Undefined for a folder with nothing below it. */
  expanded?: boolean
  onToggle?: () => void
  onSelect?: () => void
  onRename?: () => void
  onMove?: () => void
  onSort?: () => void
  onMakeSecret?: () => void
  onRemove?: () => void
}

export function FolderRow({
  name, title, icon = <FolderIcon />, depth = 0, selected = false, disabled = false, expanded, onToggle, onSelect,
  onRename, onMove, onSort, onMakeSecret, onRemove
}: RowProps) {
  const buttons = [
    { label: 'Перемістити папку', icon: <DriveFileMoveIcon />, run: onMove },
    { label: 'Розкласти за датою (рік/місяць)', icon: <CalendarMonthIcon />, run: onSort },
    { label: 'Зробити секретною', icon: <LockOutlinedIcon />, run: onMakeSecret },
    { label: 'Перейменувати папку', icon: <DriveFileRenameOutlineIcon />, run: onRename },
    { label: 'Прибрати з бібліотеки (файли лишаються на диску)', icon: <CloseIcon />, run: onRemove }
  ].filter(button => button.run)

  return (
    <Box
      className={selected ? 'mt-row mt-on' : 'mt-row'}
      sx={{
        display: 'flex',
        alignItems: 'center',
        pl: depth * 1.5 + 0.5,
        pr: 1,
        py: 0.3,
        cursor: disabled ? 'default' : 'pointer',
        borderRadius: 1,
        bgcolor: selected ? 'primary.main' : 'transparent',
        color: selected ? 'primary.contrastText' : 'text.primary',
        '&:hover': { bgcolor: selected ? 'primary.dark' : 'action.hover' },
        // Out of sight they leave their room to the name.
        '&:not(:hover):not(:focus-within) .row-btn': selected || disabled ? {} : { width: 0, p: 0, overflow: 'hidden', opacity: 0 },
        transition: 'background-color 0.15s'
      }}
      onClick={disabled ? undefined : onSelect}
    >
      {expanded !== undefined ? (
        <Box
          component="span"
          onClick={(e) => { e.stopPropagation(); onToggle?.() }}
          sx={{ display: 'flex', alignItems: 'center', mr: 0.3 }}
        >
          {expanded ? <ExpandMoreIcon fontSize="small" /> : <ChevronRightIcon fontSize="small" />}
        </Box>
      ) : (
        <Box sx={{ width: 20, mr: 0.3, flexShrink: 0 }} />
      )}
      {React.cloneElement(icon, {
        // Some looks draw a picture of a folder over that class.
        className: icon.props.className ?? 'mt-folder', fontSize: 'small',
        sx: { mr: 0.8, color: selected ? 'inherit' : 'warning.main', opacity: disabled ? 0.4 : 1 }
      })}
      <Typography
        variant="body2"
        noWrap
        title={title}
        sx={{ flex: 1, minWidth: 0, fontSize: '0.82rem', fontWeight: selected ? 600 : 400, opacity: disabled ? 0.5 : 1 }}
      >
        {name}
      </Typography>
      {buttons.map(button => (
        <Tooltip key={button.label} title={button.label}>
          <IconButton
            className="row-btn"
            size="small"
            aria-label={button.label}
            onClick={e => { e.stopPropagation(); button.run?.() }}
            sx={{ p: 0.25, color: selected ? 'inherit' : 'text.secondary', '& svg': { fontSize: 16 } }}
          >
            {button.icon}
          </IconButton>
        </Tooltip>
      ))}
    </Box>
  )
}

interface Props {
  node: FolderNode
  selectedPath: string
  onSelect: (node: FolderNode) => void
  onRename: (node: FolderNode) => void
  onMove: (node: FolderNode) => void
  onSort: (node: FolderNode) => void
  /** Takes a library folder out of the library; the folders below it have no such button. */
  onRemove?: () => void
  /** Absent when the API cannot encrypt folders. */
  onMakeSecret?: (node: FolderNode) => void
  startExpanded?: boolean
  /** Changes when the chosen folder is to be shown again, though it is the same one. */
  revealed?: number
  depth?: number
}

export function FolderTreeNode({
  node, selectedPath, onSelect, onRename, onMove, onSort, onRemove, onMakeSecret, startExpanded = false, revealed = 0, depth = 0
}: Props) {
  const chosen = !!selectedPath && folderKey(selectedPath) === folderKey(node.path)
  // A folder opened from elsewhere is below this one. Opened once for it, so that the user can close it again.
  const wanted = selectedPath && !chosen && isInside(selectedPath, node.path) ? `${folderKey(selectedPath)}|${revealed}` : ''
  const [openedFor, setOpenedFor] = useState(wanted)
  const [expanded, setExpanded] = useState(startExpanded || !!wanted)
  if (wanted !== openedFor) {
    setOpenedFor(wanted)
    if (wanted) setExpanded(true)
  }
  const hasChildren = node.children.length > 0

  return (
    <Box>
      <FolderRow
        name={node.name || node.path}
        title={node.path}
        icon={node.secret ? <LockIcon className="mt-lock" titleAccess="Секретна папка" /> : expanded && hasChildren ? <FolderOpenIcon /> : <FolderIcon />}
        depth={depth}
        selected={chosen}
        expanded={hasChildren ? expanded : undefined}
        onToggle={() => setExpanded(!expanded)}
        onSelect={() => onSelect(node)}
        onRename={() => onRename(node)}
        onMove={() => onMove(node)}
        onSort={node.secret ? undefined : () => onSort(node)}
        onMakeSecret={node.secret || !onMakeSecret ? undefined : () => onMakeSecret(node)}
        onRemove={onRemove}
      />

      {expanded && hasChildren && (
        <Box>
          {node.children.map(child => (
            <FolderTreeNode
              key={child.path}
              node={child}
              selectedPath={selectedPath}
              onSelect={onSelect}
              onRename={onRename}
              onMove={onMove}
              onSort={onSort}
              onMakeSecret={onMakeSecret}
              revealed={revealed}
              depth={depth + 1}
            />
          ))}
        </Box>
      )}
    </Box>
  )
}
