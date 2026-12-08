/**
 * @jest-environment jsdom
 */

import '@testing-library/jest-dom';
import type { ComponentProps } from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Theme } from '@radix-ui/themes';
import MenuCard from '.';

// --- Mocks -----------------------------------------------------------------

const mockMessages: Record<string, string | ((values?: Record<string, string>) => string)> = {
  lockShifts: 'Lock shift signups',
  unlockShifts: 'Unlock shift signups',
  archive: 'Archive',
  unarchive: 'Unarchive',
  update: 'Update',
  delete: 'Delete',
  cancel: 'Cancel',
  menu: 'Menu',
  confirmDeletion: 'Confirm Deletion',
  confirmText: (values) => `Are you sure you want to delete "${values?.title}"?`
};

jest.mock('next-intl', () => ({
  useTranslations: () => (key: string, values?: Record<string, string>) => {
    const message = mockMessages[key];
    return typeof message === 'function' ? message(values) : (message ?? key);
  }
}));

// Render a plain anchor. It has to forward props and the ref, because the menu item
// hands its role and handlers to it through asChild.
jest.mock('next/link', () => {
  const React = require('react');
  return {
    __esModule: true,
    default: React.forwardRef(({ href, children, ...props }: any, ref: any) =>
      React.createElement('a', { href, ref, ...props }, children)
    )
  };
});

// jsdom lacks several browser APIs that Radix menus, dialogs and ScrollArea rely on.
beforeAll(() => {
  window.HTMLElement.prototype.scrollIntoView = jest.fn();
  window.HTMLElement.prototype.hasPointerCapture = jest.fn();
  window.HTMLElement.prototype.setPointerCapture = jest.fn();
  window.HTMLElement.prototype.releasePointerCapture = jest.fn();
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

// --- Helpers -----------------------------------------------------------------

type Props = ComponentProps<typeof MenuCard>;

const noop = async () => {};

const renderCard = (props: Props = {}) => {
  // Radix sets pointer-events: none on the body while a menu or dialog is open
  const user = userEvent.setup({ pointerEventsCheck: 0 });
  render(
    <Theme>
      <MenuCard {...props} />
    </Theme>
  );
  return { user };
};

type User = ReturnType<typeof userEvent.setup>;

/** The menu's trigger. It's the only button on the card while the menu is closed. */
const menuButton = () => screen.getByRole('button', { name: 'Menu' });

const openMenu = async (user: User) => {
  await user.click(menuButton());
  await screen.findByRole('menu');
};

const menuItem = (name: string) => screen.getByRole('menuitem', { name });

const menuItemNames = () => screen.getAllByRole('menuitem').map((el) => el.textContent);

/** Every action, with the prop that enables it and the label it shows. */
const ACTIONS = [
  { prop: 'onLockShifts', label: 'Lock shift signups' },
  { prop: 'onUnlockShifts', label: 'Unlock shift signups' },
  { prop: 'onArchive', label: 'Archive' },
  { prop: 'onUnarchive', label: 'Unarchive' },
  { prop: 'updateUri', label: 'Update' },
  { prop: 'onDelete', label: 'Delete' }
] as const;

const withAction = (prop: (typeof ACTIONS)[number]['prop'], value?: unknown): Props =>
  ({ [prop]: value ?? (prop === 'updateUri' ? '/update' : noop) }) as Props;

const allActions: Props = {
  onLockShifts: noop,
  onUnlockShifts: noop,
  onArchive: noop,
  onUnarchive: noop,
  updateUri: '/update',
  onDelete: noop
};

// --- Tests ---------------------------------------------------------------------

describe('MenuCard', () => {
  describe('content', () => {
    it('renders the title as a level 3 heading', () => {
      renderCard({ title: 'Summer Fest' });
      expect(screen.getByRole('heading', { level: 3, name: 'Summer Fest' })).toBeInTheDocument();
    });

    it('renders titleNode instead of the title when both are given', () => {
      renderCard({ title: 'Plain title', titleNode: <span>Fancy title</span> });

      const heading = screen.getByRole('heading', { level: 3 });
      expect(heading).toHaveTextContent('Fancy title');
      expect(heading).not.toHaveTextContent('Plain title');
    });

    it('renders its children', () => {
      renderCard({ title: 'Summer Fest', children: <p>Card body</p> });
      expect(screen.getByText('Card body')).toBeInTheDocument();
    });
  });

  describe('the menu button', () => {
    it('is not shown when there are no actions', () => {
      renderCard({ title: 'Summer Fest' });
      expect(screen.queryByRole('button')).not.toBeInTheDocument();
    });

    it.each(ACTIONS)('is shown when only $prop is given', ({ prop }) => {
      renderCard(withAction(prop));
      expect(menuButton()).toBeInTheDocument();
    });
  });

  describe('the menu', () => {
    it('stays closed until the button is clicked', () => {
      renderCard(allActions);
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    });

    it('lists the actions in order: lock, unlock, archive, unarchive, update, delete', async () => {
      const { user } = renderCard(allActions);

      await openMenu(user);

      expect(menuItemNames()).toEqual([
        'Lock shift signups',
        'Unlock shift signups',
        'Archive',
        'Unarchive',
        'Update',
        'Delete'
      ]);
    });

    it.each(ACTIONS)('shows only "$label" when only $prop is given', async ({ prop, label }) => {
      const { user } = renderCard(withAction(prop));

      await openMenu(user);

      expect(menuItemNames()).toEqual([label]);
    });

    it('can be dismissed with Escape', async () => {
      const { user } = renderCard(allActions);
      await openMenu(user);

      await user.keyboard('{Escape}');

      await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
    });
  });

  describe('selecting an action', () => {
    it.each(ACTIONS.filter(({ prop }) => prop !== 'updateUri' && prop !== 'onDelete'))(
      'calls $prop once when "$label" is selected',
      async ({ prop, label }) => {
        const handler = jest.fn().mockResolvedValue(undefined);
        const { user } = renderCard(withAction(prop, handler));
        await openMenu(user);

        await user.click(menuItem(label));

        expect(handler).toHaveBeenCalledTimes(1);
      }
    );

    it('does not call any handler just by opening the menu', async () => {
      const handlers = {
        onLockShifts: jest.fn(),
        onUnlockShifts: jest.fn(),
        onArchive: jest.fn(),
        onUnarchive: jest.fn(),
        onDelete: jest.fn()
      };
      const { user } = renderCard(handlers);

      await openMenu(user);

      Object.values(handlers).forEach((handler) => expect(handler).not.toHaveBeenCalled());
    });

    it('closes the menu after an action is selected', async () => {
      const { user } = renderCard({ onArchive: jest.fn().mockResolvedValue(undefined) });
      await openMenu(user);

      await user.click(menuItem('Archive'));

      await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
    });

    it('turns the update item into a link to updateUri', async () => {
      const { user } = renderCard({ updateUri: '/update-event/123' });
      await openMenu(user);

      const link = menuItem('Update');

      expect(link.tagName).toBe('A');
      expect(link).toHaveAttribute('href', '/update-event/123');
    });
  });

  describe('deleting', () => {
    const openConfirmation = async (user: User) => {
      await openMenu(user);
      await user.click(menuItem('Delete'));
      return screen.findByRole('dialog');
    };

    it('asks for confirmation instead of deleting straight away', async () => {
      const onDelete = jest.fn().mockResolvedValue(undefined);
      const { user } = renderCard({ title: 'Summer Fest', onDelete });

      const dialog = await openConfirmation(user);

      expect(within(dialog).getByRole('heading', { name: 'Confirm Deletion' })).toBeInTheDocument();
      expect(onDelete).not.toHaveBeenCalled();
    });

    it('names the card in the confirmation text', async () => {
      const { user } = renderCard({ title: 'Summer Fest', onDelete: noop });

      const dialog = await openConfirmation(user);

      expect(dialog).toHaveTextContent('Are you sure you want to delete "Summer Fest"?');
    });

    it('calls onDelete once, and closes the dialog, when the deletion is confirmed', async () => {
      const onDelete = jest.fn().mockResolvedValue(undefined);
      const { user } = renderCard({ title: 'Summer Fest', onDelete });
      const dialog = await openConfirmation(user);

      await user.click(within(dialog).getByRole('button', { name: 'Delete' }));

      expect(onDelete).toHaveBeenCalledTimes(1);
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    });

    it('does not delete, and closes the dialog, when Cancel is clicked', async () => {
      const onDelete = jest.fn().mockResolvedValue(undefined);
      const { user } = renderCard({ title: 'Summer Fest', onDelete });
      const dialog = await openConfirmation(user);

      await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));

      expect(onDelete).not.toHaveBeenCalled();
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    });

    it('does not delete when the dialog is dismissed with Escape', async () => {
      const onDelete = jest.fn().mockResolvedValue(undefined);
      const { user } = renderCard({ title: 'Summer Fest', onDelete });
      await openConfirmation(user);

      await user.keyboard('{Escape}');

      expect(onDelete).not.toHaveBeenCalled();
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    });
  });
});
