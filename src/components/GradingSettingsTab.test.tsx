import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { GradingSettingsTab } from './GradingSettingsTab';
import { DEFAULT_AI_CONFIG } from '../services/storage/profileStorage';

describe('GradingSettingsTab', () => {
  it('permite cambiar la política de publicación, el desglose de rúbrica y la doble corrección', () => {
    const onChangePublishMode = vi.fn();
    const onToggleRubricBreakdownInFeedback = vi.fn();
    const onChangeDoubleCheckMode = vi.fn();

    render(
      <GradingSettingsTab
        aiConfig={DEFAULT_AI_CONFIG}
        onChangePublishMode={onChangePublishMode}
        onToggleRubricBreakdownInFeedback={onToggleRubricBreakdownInFeedback}
        onChangeDoubleCheckMode={onChangeDoubleCheckMode}
      />
    );

    const select = screen.getByLabelText(/Política de publicación de notas/i);
    expect(select).toHaveValue('confirm');
    fireEvent.change(select, { target: { value: 'draft_only' } });
    expect(onChangePublishMode).toHaveBeenCalledWith('draft_only');

    const checkbox = screen.getByLabelText(/Incluir desglose de rúbrica en el feedback del alumno/i);
    expect(checkbox).toBeChecked();
    fireEvent.click(checkbox);
    expect(onToggleRubricBreakdownInFeedback).toHaveBeenCalledWith(false);

    const doubleCheckSelect = screen.getByLabelText(/Doble corrección/i);
    expect(doubleCheckSelect).toHaveValue('off');
    fireEvent.change(doubleCheckSelect, { target: { value: 'low_confidence' } });
    expect(onChangeDoubleCheckMode).toHaveBeenCalledWith('low_confidence');
  });
});
