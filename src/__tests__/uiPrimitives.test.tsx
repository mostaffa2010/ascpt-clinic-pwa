import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Modal } from '@/shared/components/ui/Modal';

describe('Primitive UI Components Foundation', () => {
  describe('Button Component', () => {
    it('renders normal button and handles click event', () => {
      const handleClick = vi.fn();
      render(<Button onClick={handleClick}>حفظ الجلسة</Button>);

      const btn = screen.getByRole('button', { name: /حفظ الجلسة/i });
      expect(btn).toBeInTheDocument();
      fireEvent.click(btn);
      expect(handleClick).toHaveBeenCalledTimes(1);
    });

    it('disables button and displays accessible spinner when isLoading is true', () => {
      const handleClick = vi.fn();
      render(
        <Button isLoading onClick={handleClick}>
          حفظ
        </Button>
      );

      const btn = screen.getByRole('button');
      expect(btn).toBeDisabled();
      expect(btn).toHaveAttribute('aria-busy', 'true');
      expect(screen.getByRole('status')).toBeInTheDocument();

      fireEvent.click(btn);
      expect(handleClick).not.toHaveBeenCalled();
    });

    it('properly applies disabled styling and prevents action when disabled', () => {
      const handleClick = vi.fn();
      render(
        <Button disabled onClick={handleClick}>
          غير متاح
        </Button>
      );

      const btn = screen.getByRole('button', { name: /غير متاح/i });
      expect(btn).toBeDisabled();
      fireEvent.click(btn);
      expect(handleClick).not.toHaveBeenCalled();
    });
  });

  describe('Input Component', () => {
    it('associates label with input element via id', () => {
      render(<Input label="اسم المريض" placeholder="اكتب الاسم" />);

      const input = screen.getByLabelText(/اسم المريض/i);
      expect(input).toBeInTheDocument();
      expect(input).toHaveAttribute('placeholder', 'اكتب الاسم');
    });

    it('displays error message and sets aria-invalid and aria-describedby', () => {
      render(
        <Input
          label="الرقم القومي"
          error="الرقم القومي يجب أن يتكون من 14 رقم"
        />
      );

      const input = screen.getByLabelText(/الرقم القومي/i);
      expect(input).toHaveAttribute('aria-invalid', 'true');

      const errorMsg = screen.getByRole('alert');
      expect(errorMsg).toHaveTextContent(/الرقم القومي يجب أن يتكون من 14 رقم/i);

      const describedBy = input.getAttribute('aria-describedby');
      expect(errorMsg).toHaveAttribute('id', describedBy);
    });
  });

  describe('Modal Component', () => {
    it('does not render content when isOpen is false', () => {
      render(
        <Modal isOpen={false} onClose={() => {}}>
          <div>محتوى النافذة</div>
        </Modal>
      );

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(screen.queryByText(/محتوى النافذة/i)).not.toBeInTheDocument();
    });

    it('renders accessible dialog with title and closes on escape key', () => {
      const handleClose = vi.fn();
      render(
        <Modal isOpen={true} onClose={handleClose} title="نافذة تسجيل موعد">
          <div>محتوى النافذة التفاعلية</div>
        </Modal>
      );

      const dialog = screen.getByRole('dialog');
      expect(dialog).toBeInTheDocument();
      expect(dialog).toHaveAttribute('aria-modal', 'true');
      expect(screen.getByText('نافذة تسجيل موعد')).toBeInTheDocument();

      // Trigger Escape key
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(handleClose).toHaveBeenCalledTimes(1);
    });
  });
});
