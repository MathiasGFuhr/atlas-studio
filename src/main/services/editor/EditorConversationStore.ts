/**
 * Persistência atômica do histórico conversacional do chat do editor.
 *
 * Mesmo padrão de `CreativeDirectorSessionStore`: JSON atômico por projeto em
 * `%userData%/editor-conversations/`, isolamento absoluto por projeto, isolado
 * entre produções. Sobrevive a fechamento de painel, troca de tela e reinício do app.
 */

import fs from 'node:fs'
import path from 'node:path'
import {
  emptyConversation,
  type EditorConversation,
  type EditorConversationMessage,
} from '../../../shared/editor/editorConversation'
import { getUserDataPath } from '../../paths'

const MAX_MESSAGES_PER_PROJECT = 200

function safeProjectKey(raw: string): string {
  return (
    String(raw ?? '')
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 96) || 'default'
  )
}

export class EditorConversationStore {
  private readonly rootDirOverride?: string

  constructor(rootDir?: string) {
    this.rootDirOverride = rootDir ? path.resolve(rootDir) : undefined
  }

  private resolveRootDir(): string {
    if (this.rootDirOverride) return this.rootDirOverride
    return path.resolve(getUserDataPath(), 'editor-conversations')
  }

  private projectFilePath(projectId: string): string {
    return path.join(this.resolveRootDir(), `${safeProjectKey(projectId)}.json`)
  }

  getConversation(projectId: string): EditorConversation {
    const file = this.projectFilePath(projectId)
    if (!fs.existsSync(file)) return emptyConversation(projectId)
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as EditorConversation
      if (!parsed || !Array.isArray(parsed.messages)) return emptyConversation(projectId)
      return {
        ...emptyConversation(projectId),
        ...parsed,
        projectId,
        messages: parsed.messages.slice(-MAX_MESSAGES_PER_PROJECT),
      }
    } catch {
      return emptyConversation(projectId)
    }
  }

  appendMessage(projectId: string, message: EditorConversationMessage): EditorConversation {
    const conversation = this.getConversation(projectId)
    if (
      message.clientMessageId &&
      conversation.messages.some(
        (existing) => existing.role === message.role && existing.clientMessageId === message.clientMessageId,
      )
    ) {
      return conversation
    }
    conversation.messages.push(message)
    if (conversation.messages.length > MAX_MESSAGES_PER_PROJECT) {
      conversation.messages = conversation.messages.slice(-MAX_MESSAGES_PER_PROJECT)
    }
    return this.saveConversation(conversation)
  }

  saveConversation(conversation: EditorConversation): EditorConversation {
    const dir = this.resolveRootDir()
    fs.mkdirSync(dir, { recursive: true })
    const stamped: EditorConversation = {
      ...conversation,
      updatedAt: new Date().toISOString(),
    }
    const target = this.projectFilePath(stamped.projectId)
    const tmp = `${target}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(stamped, null, 2), 'utf8')
    try {
      fs.renameSync(tmp, target)
    } catch {
      fs.copyFileSync(tmp, target)
      try {
        fs.unlinkSync(tmp)
      } catch {
        /* ignore */
      }
    }
    return stamped
  }

  clearConversation(projectId: string): EditorConversation {
    const file = this.projectFilePath(projectId)
    try {
      if (fs.existsSync(file)) fs.unlinkSync(file)
    } catch {
      /* ignore */
    }
    return emptyConversation(projectId)
  }
}

export const defaultEditorConversationStore = new EditorConversationStore()