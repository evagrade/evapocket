import { describe, it, expect, beforeEach } from 'vitest';
import {
  ConversationStorage,
  deserializeMessages,
  extractLlmTurns,
  generateConversationTitle,
  serializeMessages,
} from './conversationStorage';
import type { ConversationRecord } from '../../types/conversation';
import type { ChatMessage } from '../../components/ChatArea';

describe('ConversationStorage', () => {
  beforeEach(async () => {
    await ConversationStorage._clearFallbackForTests();
  });

  it('genera títulos limpios truncados cuando el mensaje es largo', () => {
    expect(generateConversationTitle('   ')).toBe('Nueva conversación');
    expect(generateConversationTitle('¿Quién falta por entregar?\n')).toBe(
      '¿Quién falta por entregar?'
    );
    const longMsg =
      'Evalúa todas las entregas pendientes de la tarea de Scratch en 2º ESO y prepara un resumen';
    const title = generateConversationTitle(longMsg, 40);
    expect(title.length).toBeLessThanOrEqual(40);
    expect(title.endsWith('…')).toBe(true);
  });

  it('serializa y deserializa mensajes omitiendo el saludo inicial welcome', () => {
    const msgs: ChatMessage[] = [
      { id: 'welcome', sender: 'assistant', text: '¡Hola!', timestamp: new Date('2026-11-22T08:00:00Z') },
      { id: 'u1', sender: 'user', text: 'Lista mis cursos', timestamp: new Date('2026-11-22T08:01:00Z') },
      { id: 'a1', sender: 'assistant', text: 'Tienes 4 cursos.', timestamp: new Date('2026-11-22T08:01:05Z') },
    ];

    const serialized = serializeMessages(msgs);
    expect(serialized).toHaveLength(2);
    expect(serialized[0].id).toBe('u1');

    const restored = deserializeMessages(serialized);
    expect(restored).toHaveLength(2);
    expect(restored[0].timestamp).toBeInstanceOf(Date);
    expect(extractLlmTurns(restored)).toEqual([
      { role: 'user', content: 'Lista mis cursos' },
      { role: 'assistant', content: 'Tienes 4 cursos.' },
    ]);
  });

  it('guarda, lista por perfil ordenadas por fecha, renombra y elimina conversaciones', async () => {
    const convA: ConversationRecord = {
      id: 'conv-1',
      profileId: 'prof-aules',
      courseId: 385142,
      courseName: '2º ESO PIAR',
      title: 'Entregas Scratch',
      createdAt: 1000,
      updatedAt: 1000,
      messageCount: 2,
      messages: [
        { id: 'm1', sender: 'user', text: 'Hola', timestamp: '2026-11-22T08:00:00Z' },
        { id: 'm2', sender: 'assistant', text: 'Buenas', timestamp: '2026-11-22T08:00:02Z' },
      ],
    };
    const convB: ConversationRecord = {
      id: 'conv-2',
      profileId: 'prof-aules',
      courseId: null,
      title: 'Resumen general',
      createdAt: 2000,
      updatedAt: 3000,
      messageCount: 1,
      messages: [{ id: 'm3', sender: 'user', text: 'Plazos', timestamp: '2026-11-22T09:00:00Z' }],
    };
    const convOtherProfile: ConversationRecord = {
      id: 'conv-3',
      profileId: 'prof-otro',
      courseId: null,
      title: 'Otro centro',
      createdAt: 4000,
      updatedAt: 4000,
      messageCount: 1,
      messages: [{ id: 'm4', sender: 'user', text: 'Test', timestamp: '2026-11-22T10:00:00Z' }],
    };

    await ConversationStorage.saveConversation(convA);
    await ConversationStorage.saveConversation(convB);
    await ConversationStorage.saveConversation(convOtherProfile);

    const aulesList = await ConversationStorage.listConversations('prof-aules');
    expect(aulesList.map((c) => c.id)).toEqual(['conv-2', 'conv-1']);

    const loaded = await ConversationStorage.getConversation('conv-1');
    expect(loaded?.messages).toHaveLength(2);
    expect(loaded?.courseName).toBe('2º ESO PIAR');

    await ConversationStorage.renameConversation('conv-1', 'Scratch corregido');
    const renamed = await ConversationStorage.getConversation('conv-1');
    expect(renamed?.title).toBe('Scratch corregido');

    await ConversationStorage.setLastConversationId('prof-aules', 'conv-1');
    expect(await ConversationStorage.getLastConversationId('prof-aules')).toBe('conv-1');

    await ConversationStorage.deleteConversation('conv-1');
    expect(await ConversationStorage.getConversation('conv-1')).toBeNull();
    const afterDelete = await ConversationStorage.listConversations('prof-aules');
    expect(afterDelete.map((c) => c.id)).toEqual(['conv-2']);
  });
});
