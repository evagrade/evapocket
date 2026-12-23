import type { ChatMessage } from '../../components/ChatArea';
import type {
  ConversationMeta,
  ConversationRecord,
  StoredChatMessage,
} from '../../types/conversation';

const DB_NAME = 'evapocket_conversations_db';
const DB_VERSION = 1;
const STORE_CONVERSATIONS = 'conversations';
const STORE_MESSAGES = 'messages';
const STORE_META = 'meta';

const LS_CONVERSATIONS_KEY = 'evapocket_fallback_conversations';
const LS_MESSAGES_PREFIX = 'evapocket_fallback_messages_';
const LS_LAST_PREFIX = 'evapocket_fallback_last_conv_';

interface MessagesRow {
  conversationId: string;
  messages: StoredChatMessage[];
}

interface MetaRow {
  key: string;
  value: string;
}

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_CONVERSATIONS)) {
        const store = db.createObjectStore(STORE_CONVERSATIONS, { keyPath: 'id' });
        store.createIndex('by_profileId', 'profileId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_MESSAGES)) {
        db.createObjectStore(STORE_MESSAGES, { keyPath: 'conversationId' });
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbPromise = null;
      reject(req.error);
    };
  });
  return dbPromise;
}

function idbRequest<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function idbTransactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

// Fallback en localStorage (tests en jsdom o entornos sin IndexedDB)
function readFallbackConversations(): ConversationMeta[] {
  try {
    const raw = localStorage.getItem(LS_CONVERSATIONS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ConversationMeta[]) : [];
  } catch {
    return [];
  }
}

function writeFallbackConversations(list: ConversationMeta[]): void {
  try {
    localStorage.setItem(LS_CONVERSATIONS_KEY, JSON.stringify(list));
  } catch {
    // ignore quota errors
  }
}

export function generateConversationTitle(firstUserMessage: string, maxLength = 48): string {
  const cleaned = firstUserMessage.replace(/\s+/g, ' ').trim();
  if (!cleaned) return 'Nueva conversación';
  if (cleaned.length <= maxLength) return cleaned;
  return `${cleaned.slice(0, maxLength - 1).trimEnd()}…`;
}

export function serializeMessages(messages: ChatMessage[]): StoredChatMessage[] {
  return messages
    .filter((m) => m.id !== 'welcome')
    .map((m) => ({
      id: m.id,
      sender: m.sender,
      text: m.text,
      timestamp:
        m.timestamp instanceof Date && !Number.isNaN(m.timestamp.getTime())
          ? m.timestamp.toISOString()
          : new Date().toISOString(),
      ...(m.pendingApproval ? { pendingApproval: m.pendingApproval } : {}),
      ...(m.pendingBulkReminder ? { pendingBulkReminder: m.pendingBulkReminder } : {}),
      ...(m.pendingContentPublish ? { pendingContentPublish: m.pendingContentPublish } : {}),
      ...(m.pendingCourseBlueprint ? { pendingCourseBlueprint: m.pendingCourseBlueprint } : {}),
      ...(m.taskList ? { taskList: m.taskList } : {}),
      ...(m.pendingGradingList ? { pendingGradingList: m.pendingGradingList } : {}),
      ...(m.rubric ? { rubric: m.rubric } : {}),
      ...(m.courseReview ? { courseReview: m.courseReview } : {}),
      ...(m.missingSubmissions ? { missingSubmissions: m.missingSubmissions } : {}),
      ...(m.gradebookAudit ? { gradebookAudit: m.gradebookAudit } : {}),
      ...(m.gradebookExplorer ? { gradebookExplorer: m.gradebookExplorer } : {}),
    }));
}

export function deserializeMessages(stored: StoredChatMessage[]): ChatMessage[] {
  return stored.map((m) => ({
    id: m.id,
    sender: m.sender,
    text: m.text,
    timestamp: new Date(m.timestamp),
    ...(m.pendingApproval ? { pendingApproval: m.pendingApproval } : {}),
    ...(m.pendingBulkReminder ? { pendingBulkReminder: m.pendingBulkReminder } : {}),
    ...(m.pendingContentPublish ? { pendingContentPublish: m.pendingContentPublish } : {}),
    ...(m.pendingCourseBlueprint ? { pendingCourseBlueprint: m.pendingCourseBlueprint } : {}),
    ...(m.taskList ? { taskList: m.taskList } : {}),
    ...(m.pendingGradingList ? { pendingGradingList: m.pendingGradingList } : {}),
    ...(m.rubric ? { rubric: m.rubric } : {}),
    ...(m.courseReview ? { courseReview: m.courseReview } : {}),
    ...(m.missingSubmissions ? { missingSubmissions: m.missingSubmissions } : {}),
    ...(m.gradebookAudit ? { gradebookAudit: m.gradebookAudit } : {}),
    ...(m.gradebookExplorer ? { gradebookExplorer: m.gradebookExplorer } : {}),
  }));
}

export function extractLlmTurns(
  messages: ChatMessage[]
): Array<{ role: 'user' | 'assistant'; content: string }> {
  return messages
    .filter((m) => m.id !== 'welcome' && (m.sender === 'user' || m.sender === 'assistant'))
    .map((m) => ({
      role: m.sender as 'user' | 'assistant',
      content: m.text,
    }));
}

export const ConversationStorage = {
  async listConversations(profileId: string): Promise<ConversationMeta[]> {
    if (!profileId) return [];

    if (!hasIndexedDb()) {
      return readFallbackConversations()
        .filter((c) => c.profileId === profileId)
        .sort((a, b) => b.updatedAt - a.updatedAt);
    }

    try {
      const db = await openDb();
      const tx = db.transaction(STORE_CONVERSATIONS, 'readonly');
      const index = tx.objectStore(STORE_CONVERSATIONS).index('by_profileId');
      const items = (await idbRequest(index.getAll(profileId))) as ConversationMeta[];
      return items.sort((a, b) => b.updatedAt - a.updatedAt);
    } catch {
      return readFallbackConversations()
        .filter((c) => c.profileId === profileId)
        .sort((a, b) => b.updatedAt - a.updatedAt);
    }
  },

  async getConversation(id: string): Promise<ConversationRecord | null> {
    if (!id) return null;

    if (!hasIndexedDb()) {
      const meta = readFallbackConversations().find((c) => c.id === id);
      if (!meta) return null;
      let messages: StoredChatMessage[] = [];
      try {
        const raw = localStorage.getItem(`${LS_MESSAGES_PREFIX}${id}`);
        if (raw) messages = JSON.parse(raw) as StoredChatMessage[];
      } catch {
        messages = [];
      }
      return { ...meta, messages };
    }

    try {
      const db = await openDb();
      const tx = db.transaction([STORE_CONVERSATIONS, STORE_MESSAGES], 'readonly');
      const meta = (await idbRequest(
        tx.objectStore(STORE_CONVERSATIONS).get(id)
      )) as ConversationMeta | undefined;
      if (!meta) return null;
      const msgRow = (await idbRequest(
        tx.objectStore(STORE_MESSAGES).get(id)
      )) as MessagesRow | undefined;
      return {
        ...meta,
        messages: msgRow?.messages ?? [],
      };
    } catch {
      return null;
    }
  },

  async saveConversation(record: ConversationRecord): Promise<void> {
    const { messages, ...meta } = record;
    const normalizedMeta: ConversationMeta = {
      ...meta,
      messageCount: messages.length,
    };

    if (!hasIndexedDb()) {
      const list = readFallbackConversations();
      const idx = list.findIndex((c) => c.id === normalizedMeta.id);
      if (idx >= 0) {
        list[idx] = normalizedMeta;
      } else {
        list.push(normalizedMeta);
      }
      writeFallbackConversations(list);
      try {
        localStorage.setItem(`${LS_MESSAGES_PREFIX}${normalizedMeta.id}`, JSON.stringify(messages));
      } catch {
        // ignore quota errors
      }
      return;
    }

    const db = await openDb();
    const tx = db.transaction([STORE_CONVERSATIONS, STORE_MESSAGES], 'readwrite');
    tx.objectStore(STORE_CONVERSATIONS).put(normalizedMeta);
    tx.objectStore(STORE_MESSAGES).put({
      conversationId: normalizedMeta.id,
      messages,
    } satisfies MessagesRow);
    await idbTransactionDone(tx);
  },

  async renameConversation(id: string, title: string): Promise<void> {
    const trimmed = title.trim();
    if (!id || !trimmed) return;

    if (!hasIndexedDb()) {
      const list = readFallbackConversations();
      const updated = list.map((c) =>
        c.id === id ? { ...c, title: trimmed, updatedAt: Date.now() } : c
      );
      writeFallbackConversations(updated);
      return;
    }

    const db = await openDb();
    const tx = db.transaction(STORE_CONVERSATIONS, 'readwrite');
    const store = tx.objectStore(STORE_CONVERSATIONS);
    const existing = (await idbRequest(store.get(id))) as ConversationMeta | undefined;
    if (existing) {
      store.put({ ...existing, title: trimmed, updatedAt: Date.now() });
    }
    await idbTransactionDone(tx);
  },

  async deleteConversation(id: string): Promise<void> {
    if (!id) return;

    if (!hasIndexedDb()) {
      const list = readFallbackConversations().filter((c) => c.id !== id);
      writeFallbackConversations(list);
      try {
        localStorage.removeItem(`${LS_MESSAGES_PREFIX}${id}`);
      } catch {
        // ignore
      }
      return;
    }

    const db = await openDb();
    const tx = db.transaction([STORE_CONVERSATIONS, STORE_MESSAGES], 'readwrite');
    tx.objectStore(STORE_CONVERSATIONS).delete(id);
    tx.objectStore(STORE_MESSAGES).delete(id);
    await idbTransactionDone(tx);
  },

  async getLastConversationId(profileId: string): Promise<string | null> {
    if (!profileId) return null;
    const key = `lastConversationId:${profileId}`;

    if (!hasIndexedDb()) {
      try {
        return localStorage.getItem(`${LS_LAST_PREFIX}${profileId}`) || null;
      } catch {
        return null;
      }
    }

    try {
      const db = await openDb();
      const tx = db.transaction(STORE_META, 'readonly');
      const row = (await idbRequest(tx.objectStore(STORE_META).get(key))) as MetaRow | undefined;
      return row?.value || null;
    } catch {
      return null;
    }
  },

  async setLastConversationId(profileId: string, conversationId: string | null): Promise<void> {
    if (!profileId) return;
    const key = `lastConversationId:${profileId}`;

    if (!hasIndexedDb()) {
      try {
        if (conversationId) {
          localStorage.setItem(`${LS_LAST_PREFIX}${profileId}`, conversationId);
        } else {
          localStorage.removeItem(`${LS_LAST_PREFIX}${profileId}`);
        }
      } catch {
        // ignore
      }
      return;
    }

    const db = await openDb();
    const tx = db.transaction(STORE_META, 'readwrite');
    const store = tx.objectStore(STORE_META);
    if (conversationId) {
      store.put({ key, value: conversationId } satisfies MetaRow);
    } else {
      store.delete(key);
    }
    await idbTransactionDone(tx);
  },

  /** Utilidad para tests */
  async _clearFallbackForTests(): Promise<void> {
    try {
      const list = readFallbackConversations();
      for (const c of list) {
        localStorage.removeItem(`${LS_MESSAGES_PREFIX}${c.id}`);
      }
      localStorage.removeItem(LS_CONVERSATIONS_KEY);
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const k = localStorage.key(i);
        if (k && k.startsWith(LS_LAST_PREFIX)) {
          localStorage.removeItem(k);
        }
      }
    } catch {
      // ignore
    }
  },
};
