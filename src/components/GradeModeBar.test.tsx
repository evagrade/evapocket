import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { GradeModeBar } from './GradeModeBar';

describe('GradeModeBar', () => {
  it('no renderiza nada si no hay callback de cambio de curso', () => {
    const { container } = render(<GradeModeBar />);
    expect(container.firstChild).toBeNull();
  });

  it('permite cambiar el curso activo desde el desplegable sin mostrar botones de modo de notas', () => {
    const onChangeCourse = vi.fn();
    render(
      <GradeModeBar
        enabledCourses={[
          { id: 385141, name: '1º ESO TRDR' },
          { id: 385144, name: '4º ESO DIG' },
        ]}
        activeCourseId={null}
        onChangeActiveCourse={onChangeCourse}
      />
    );

    expect(screen.queryByRole('button', { name: /Borrador/i })).not.toBeInTheDocument();

    const select = screen.getByLabelText('Curso activo');
    fireEvent.change(select, { target: { value: '385144' } });
    expect(onChangeCourse).toHaveBeenCalledWith(385144);

    fireEvent.change(select, { target: { value: '' } });
    expect(onChangeCourse).toHaveBeenCalledWith(null);
  });
});
