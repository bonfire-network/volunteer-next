/**
 * Card component with a menu for CRUD actions
 * @since 2025-11-16
 * @author Michael Townsend <@continuities>
 */

'use client';

import { useTranslations } from 'next-intl';
import { DotsVerticalIcon } from '@radix-ui/react-icons';
import { Button, Card, Dialog, DropdownMenu, Flex, Heading, IconButton } from '@radix-ui/themes';
import { useRef } from 'react';
import NextLink from 'next/link';

interface Props {
  title?: string;
  titleNode?: React.ReactNode;
  children?: React.ReactNode;
  updateUri?: string;
  onDelete?: () => Promise<void>;
  onArchive?: () => Promise<void>;
  onUnarchive?: () => Promise<void>;
  onLockShifts?: () => Promise<void>;
  onUnlockShifts?: () => Promise<void>;
}
export default function MenuCard({
  title = '',
  titleNode,
  children,
  updateUri,
  onDelete,
  onArchive,
  onUnarchive,
  onLockShifts,
  onUnlockShifts
}: Props) {
  const deleteRef = useRef<HTMLButtonElement>(null);
  const t = useTranslations('MenuCard');
  const showMenu =
    updateUri || onDelete || onArchive || onUnarchive || onLockShifts || onUnlockShifts;
  return (
    <Card>
      <Flex justify="between" align="center">
        <Heading as="h3" size="4">
          {titleNode ?? title}
        </Heading>
        {showMenu && (
          <DropdownMenu.Root>
            <DropdownMenu.Trigger>
              <IconButton variant="ghost" size="2" aria-label={t('menu', { title })}>
                <DotsVerticalIcon />
              </IconButton>
            </DropdownMenu.Trigger>
            <DropdownMenu.Content>
              {onLockShifts && (
                <DropdownMenu.Item onSelect={onLockShifts}>{t('lockShifts')}</DropdownMenu.Item>
              )}
              {onUnlockShifts && (
                <DropdownMenu.Item onSelect={onUnlockShifts}>{t('unlockShifts')}</DropdownMenu.Item>
              )}
              {onArchive && (
                <DropdownMenu.Item onSelect={onArchive}>{t('archive')}</DropdownMenu.Item>
              )}
              {onUnarchive && (
                <DropdownMenu.Item onSelect={onUnarchive}>{t('unarchive')}</DropdownMenu.Item>
              )}
              {updateUri && (
                <DropdownMenu.Item asChild>
                  <NextLink href={updateUri}>{t('update')}</NextLink>
                </DropdownMenu.Item>
              )}
              {onDelete && (
                <Dialog.Root>
                  <DropdownMenu.Item
                    onClick={(e) => {
                      // Prevent the dropdown from closing
                      e.preventDefault();
                      deleteRef?.current?.click();
                    }}
                  >
                    <Dialog.Trigger ref={deleteRef}>
                      <div style={{ display: 'none' }}></div>
                    </Dialog.Trigger>
                    {t('delete')}
                  </DropdownMenu.Item>
                  <Dialog.Content>
                    <Dialog.Title>{t('confirmDeletion')}</Dialog.Title>
                    <Dialog.Description>{t('confirmText', { title })}</Dialog.Description>
                    <Flex justify="end" gap="2" mt="4">
                      <Dialog.Close>
                        <DropdownMenu.Item>
                          <Button onClick={onDelete}>{t('delete')}</Button>
                        </DropdownMenu.Item>
                      </Dialog.Close>
                      <Dialog.Close>
                        <DropdownMenu.Item>
                          <Button variant="outline">{t('cancel')}</Button>
                        </DropdownMenu.Item>
                      </Dialog.Close>
                    </Flex>
                  </Dialog.Content>
                </Dialog.Root>
              )}
            </DropdownMenu.Content>
          </DropdownMenu.Root>
        )}
      </Flex>
      {children}
    </Card>
  );
}
