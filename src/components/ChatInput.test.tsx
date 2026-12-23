import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ChatInput } from './ChatInput';

describe('ChatInput', () => {
  it('mantiene la barra limpia sin desplegable de acciones rápidas', () => {
    render(<ChatInput onSendMessage={vi.fn()} />);

    expect(screen.queryByRole('button', { name: 'Acciones rápidas' })).not.toBeInTheDocument();
    expect(screen.getByRole('textbox')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Enviar/i })).toBeInTheDocument();
  });

  it('pre-rellena el input cuando recibe un prefillRequest externo', () => {
    const onSend = vi.fn();
    render(
      <ChatInput
        onSendMessage={onSend}
        prefillRequest={{ id: 1, text: 'Corrige en borrador la tarea "Act 2" (ID: 102) aplicando esta rúbrica: ' }}
      />
    );

    const input = screen.getByRole('textbox') as HTMLInputElement;
    expect(input.value).toBe('Corrige en borrador la tarea "Act 2" (ID: 102) aplicando esta rúbrica: ');
    expect(onSend).not.toHaveBeenCalled();
  });

  it('bloquea el input y muestra el banner con CTA cuando lockBanner está activo', () => {
    const onSend = vi.fn();
    const onAction = vi.fn();
    render(
      <ChatInput
        onSendMessage={onSend}
        lockBanner={{
          message: 'Elige al menos un curso para empezar.',
          buttonLabel: '📚 Elegir cursos',
          onAction,
        }}
      />
    );

    expect(screen.getByText(/Elige al menos un curso/i)).toBeInTheDocument();
    expect(screen.getByRole('textbox')).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: /Elegir cursos/i }));
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it('permite adjuntar un archivo local y enviarlo junto al mensaje', async () => {
    const onSend = vi.fn();
    render(<ChatInput onSendMessage={onSend} />);

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(['# Planificación\nSemana 1: HTML5'], 'programacion.md', {
      type: 'text/markdown',
    });

    fireEvent.change(fileInput, { target: { files: [file] } });

    expect(await screen.findByText(/📎 programacion\.md/i)).toBeInTheDocument();

    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: 'Planifica este curso' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Enviar/i }));

    expect(onSend).toHaveBeenCalledTimes(1);
    expect(onSend.mock.calls[0][0]).toBe('Planifica este curso');
    expect(onSend.mock.calls[0][1]).toHaveLength(1);
    expect(onSend.mock.calls[0][1][0].fileName).toBe('programacion.md');
    expect(onSend.mock.calls[0][1][0].extractedText).toContain('Semana 1: HTML5');
  });
});
