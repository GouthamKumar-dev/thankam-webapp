import { useEffect, useMemo, useState } from 'react';
import type { MRT_ColumnDef } from 'material-react-table';
import { Edit3, Plus, Trash2 } from 'lucide-react';
import { PageShell } from '@/layouts/page-shell';
import { Card } from '@/components/ui/card';
import { DataTable } from '@/components/common/data-table';
import { itemsService, ItemRow } from '@/features/items/items.service';
import { categoriesService, CategoryNode } from '@/features/categories/categories.service';
import { SectionHeader } from '@/components/common/section-header';
import { FormDialog, FormDialogFooter } from '@/components/common/form-dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { SelectInput } from '@/components/ui/select-input';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import { useConfirmModal } from '@/hooks/use-confirm-modal';

type CategoryOption = { id: string; path: string; isLeaf: boolean };

const UNIT_OPTIONS = ['plate', 'bowl', 'glass', 'piece', 'scoop'] as const;

export function ItemsPage() {
  const { confirm, confirmModal } = useConfirmModal();
  const [rows, setRows] = useState<ItemRow[]>([]);
  const [categories, setCategories] = useState<CategoryOption[]>([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [selected, setSelected] = useState<ItemRow | null>(null);
  const [aliasInput, setAliasInput] = useState('');
  const [aliasBusy, setAliasBusy] = useState(false);
  const [secondaryCategoryId, setSecondaryCategoryId] = useState('');
  const [secondaryBusy, setSecondaryBusy] = useState(false);
  const [form, setForm] = useState({
    name: '',
    description: '',
    unit: 'plate',
    categoryId: '',
  });

  const refresh = () => void itemsService.list().then((res) => setRows(res.data));

  const loadCategories = () =>
    void categoriesService.list().then((tree) => {
      const flat: CategoryOption[] = [];
      const walk = (nodes: CategoryNode[], parentPath = '') => {
        for (const node of nodes) {
          const path = parentPath ? `${parentPath} > ${node.name}` : node.name;
          flat.push({ id: node.id, path, isLeaf: (node.children ?? []).length === 0 });
          walk(node.children, path);
        }
      };
      walk(tree);
      setCategories(flat);
    });

  useEffect(() => {
    refresh();
    loadCategories();
  }, []);

  const columns = useMemo<MRT_ColumnDef<ItemRow>[]>(
    () => [
      { accessorKey: 'name', header: 'Item' },
      { accessorFn: (r) => r.category.name, header: 'Category' },
      {
        id: 'actions',
        header: 'Actions',
        Cell: ({ row }) => {
          const item = row.original;
          const addSecondaryCategory = async () => {
    if (!selected || !secondaryCategoryId) return;
    try {
      setSecondaryBusy(true);
      const created = await itemsService.addSecondaryCategory(selected.id, secondaryCategoryId);
      setSelected({
        ...selected,
        secondaryCategories: [...(selected.secondaryCategories ?? []), created],
      });
      setSecondaryCategoryId('');
      refresh();
      toast.success('Secondary category visibility added');
    } catch (error: any) {
      toast.error(error?.response?.data?.message ?? 'Could not add secondary category');
    } finally {
      setSecondaryBusy(false);
    }
  };

  const removeSecondaryCategory = async (categoryId: string) => {
    if (!selected) return;
    try {
      setSecondaryBusy(true);
      await itemsService.removeSecondaryCategory(selected.id, categoryId);
      setSelected({
        ...selected,
        secondaryCategories: (selected.secondaryCategories ?? []).filter((s) => s.categoryId !== categoryId),
      });
      refresh();
      toast.success('Secondary category visibility removed');
    } catch (error: any) {
      toast.error(error?.response?.data?.message ?? 'Could not remove secondary category');
    } finally {
      setSecondaryBusy(false);
    }
  };

  return (
            <div className="flex gap-2">
              <Button
                variant="outline"
                className="h-8 px-2.5"
                onClick={() => {
                  setSelected(item);
                  setAliasInput('');
                  setSecondaryCategoryId('');
                  setForm({
                    name: item.name,
                    description: item.description ?? '',
                    unit: item.unit && UNIT_OPTIONS.includes(item.unit as any) ? item.unit : 'plate',
                    categoryId: item.category.id,
                  });
                  setEditOpen(true);
                }}
              >
                <Edit3 size={14} />
              </Button>
              <Button variant="danger" className="h-8 px-2.5" onClick={() => void onDelete(item.id)}>
                <Trash2 size={14} />
              </Button>
            </div>
          );
        },
      },
    ],
    [],
  );

  const onCreate = async () => {
    try {
      await itemsService.create({
        name: form.name,
        description: form.description || undefined,
        unit: form.unit || undefined,
        categoryId: form.categoryId,
      });
      toast.success('Item created');
      setCreateOpen(false);
      setForm({ name: '', description: '', unit: 'plate', categoryId: '' });
      refresh();
    } catch (error: any) {
      toast.error(error?.response?.data?.message ?? 'Failed to create item');
    }
  };

  const onUpdate = async () => {
    if (!selected) return;

    try {
      await itemsService.update(selected.id, {
        name: form.name,
        description: form.description || undefined,
        unit: form.unit || undefined,
      });
      toast.success('Item updated');
      setEditOpen(false);
      refresh();
    } catch (error: any) {
      toast.error(error?.response?.data?.message ?? 'Failed to update item');
    }
  };

  const onDelete = async (id: string) => {
    const accepted = await confirm({
      title: 'Delete Item',
      description: 'Are you sure you want to delete this item?',
      confirmLabel: 'Delete',
      destructive: true,
    });
    if (!accepted) return;

    try {
      await itemsService.remove(id);
      toast.success('Item deleted');
      refresh();
    } catch (error: any) {
      toast.error(error?.response?.data?.message ?? 'Failed to delete item');
    }
  };

  const addAlias = async () => {
    if (!selected) return;
    try { setAliasBusy(true); const added = await itemsService.addAlias(selected.id, aliasInput); setSelected({ ...selected, aliases: [...(selected.aliases ?? []), added] }); setAliasInput(''); refresh(); }
    catch (error: any) { toast.error(error?.response?.data?.message ?? 'Could not add alias'); }
    finally { setAliasBusy(false); }
  };
  const removeAlias = async (id: string) => {
    if (!selected) return;
    try { setAliasBusy(true); await itemsService.removeAlias(selected.id, id); setSelected({ ...selected, aliases: (selected.aliases ?? []).filter(alias => alias.id !== id) }); refresh(); }
    catch (error: any) { toast.error(error?.response?.data?.message ?? 'Could not remove alias'); }
    finally { setAliasBusy(false); }
  };

  const addSecondaryCategory = async () => {
    if (!selected || !secondaryCategoryId) return;
    try {
      setSecondaryBusy(true);
      const created = await itemsService.addSecondaryCategory(selected.id, secondaryCategoryId);
      setSelected({
        ...selected,
        secondaryCategories: [...(selected.secondaryCategories ?? []), created],
      });
      setSecondaryCategoryId('');
      refresh();
      toast.success('Secondary category visibility added');
    } catch (error: any) {
      toast.error(error?.response?.data?.message ?? 'Could not add secondary category');
    } finally {
      setSecondaryBusy(false);
    }
  };

  const removeSecondaryCategory = async (categoryId: string) => {
    if (!selected) return;
    try {
      setSecondaryBusy(true);
      await itemsService.removeSecondaryCategory(selected.id, categoryId);
      setSelected({
        ...selected,
        secondaryCategories: (selected.secondaryCategories ?? []).filter((s) => s.categoryId !== categoryId),
      });
      refresh();
      toast.success('Secondary category visibility removed');
    } catch (error: any) {
      toast.error(error?.response?.data?.message ?? 'Could not remove secondary category');
    } finally {
      setSecondaryBusy(false);
    }
  };

  return (
    <PageShell title="Items" subtitle="Leaf-node items used in menus and quotations">
      <Card>
        <SectionHeader
          title="Item Manager"
          subtitle="Create and maintain pricing-ready event items"
          actionLabel="Add Item"
          actionIcon={<Plus size={16} className="mr-2" />}
          onAction={() => {
            setForm({ name: '', description: '', unit: 'plate', categoryId: '' });
            setCreateOpen(true);
          }}
        />
        <DataTable columns={columns} data={rows} />
      </Card>

      <FormDialog
        title="Create Item"
        description="Add an item under a leaf category"
        open={createOpen}
        onOpenChange={setCreateOpen}
      >
        <div className="space-y-3">
          <div>
            <label className="mb-1 block text-sm font-semibold">Item Name</label>
            <Input value={form.name} onChange={(e) => setForm((s) => ({ ...s, name: e.target.value }))} />
          </div>
          <div>
            <label className="mb-1 block text-sm font-semibold">Category</label>
            <SelectInput
              value={form.categoryId}
              onChange={(e) => setForm((s) => ({ ...s, categoryId: e.target.value }))}
            >
              <option value="">Select category</option>
              {categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.path}
                </option>
              ))}
            </SelectInput>
          </div>
          <div>
            <label className="mb-1 block text-sm font-semibold">Description</label>
            <Textarea
              value={form.description}
              onChange={(e) => setForm((s) => ({ ...s, description: e.target.value }))}
            />
          </div>

          <FormDialogFooter className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button onClick={() => void onCreate()}>Create</Button>
          </FormDialogFooter>
        </div>
      </FormDialog>

      <FormDialog
        title="Edit Item"
        description="Update item details"
        open={editOpen}
        onOpenChange={setEditOpen}
      >
        <div className="space-y-3">
          <div>
            <label className="mb-1 block text-sm font-semibold">Item Name</label>
            <Input value={form.name} onChange={(e) => setForm((s) => ({ ...s, name: e.target.value }))} />
          </div>
          <div>
            <label className="mb-1 block text-sm font-semibold">Description</label>
            <Textarea
              value={form.description}
              onChange={(e) => setForm((s) => ({ ...s, description: e.target.value }))}
            />
          </div>
          <div className="space-y-2 rounded-lg border p-3">
            <p className="text-sm font-semibold">Alternative names</p>
            <p className="text-xs text-slate-600">Previous names are saved when you rename an item. Changes to aliases take effect immediately.</p>
            {(selected?.aliases ?? []).map(alias => <div key={alias.id} className="flex items-center justify-between gap-2 text-sm"><span>{alias.alias}</span><Button variant="outline" disabled={aliasBusy} onClick={() => void removeAlias(alias.id)}>Remove</Button></div>)}
            <div className="flex gap-2"><Input value={aliasInput} onChange={event => setAliasInput(event.target.value)} placeholder="Alternative name" /><Button variant="outline" disabled={aliasBusy || !aliasInput.trim()} onClick={() => void addAlias()}>Add</Button></div>
          </div>
          <div className="space-y-2 rounded-lg border p-3">
            <p className="text-sm font-semibold">Secondary category visibility</p>
            <p className="text-xs text-slate-600">Display this canonical dish in additional browsing categories without duplicating the item record.</p>
            {(selected?.secondaryCategories ?? []).map((sec) => (
              <div key={sec.categoryId} className="flex items-center justify-between gap-2 text-sm">
                <span>{categories.find((c) => c.id === sec.categoryId)?.path ?? sec.category.name}</span>
                <Button variant="outline" disabled={secondaryBusy} onClick={() => void removeSecondaryCategory(sec.categoryId)}>Remove</Button>
              </div>
            ))}
            <div className="flex gap-2">
              <SelectInput value={secondaryCategoryId} onChange={(e) => setSecondaryCategoryId(e.target.value)}>
                <option value="">Select leaf category</option>
                {categories
                  .filter(
                    (c) =>
                      c.isLeaf &&
                      c.id !== selected?.category.id &&
                      !(selected?.secondaryCategories ?? []).some((s) => s.categoryId === c.id),
                  )
                  .map((c) => (
                    <option key={c.id} value={c.id}>{c.path}</option>
                  ))}
              </SelectInput>
              <Button variant="outline" disabled={secondaryBusy || !secondaryCategoryId} onClick={() => void addSecondaryCategory()}>Add</Button>
            </div>
          </div>

          <FormDialogFooter className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setEditOpen(false)}>
              Cancel
            </Button>
            <Button onClick={() => void onUpdate()}>Save Changes</Button>
          </FormDialogFooter>
        </div>
      </FormDialog>
      {confirmModal}
    </PageShell>
  );
}
