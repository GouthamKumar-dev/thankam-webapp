import {
  MaterialReactTable,
  MRT_ColumnDef,
  useMaterialReactTable,
} from 'material-react-table';

export function DataTable<T extends Record<string, any>>({
  columns,
  data,
}: {
  columns: MRT_ColumnDef<T>[];
  data: T[];
}) {
  const table = useMaterialReactTable({
    columns,
    data,
    enableDensityToggle: false,
    enableColumnFilters: false,
    enableFullScreenToggle: false,
    enableHiding: false,
    initialState: { pagination: { pageIndex: 0, pageSize: 10 } },
    muiTablePaperProps: {
      elevation: 0,
      sx: {
        borderRadius: '14px',
        border: '1px solid var(--workspace-border, #e4dfd3)',
        boxShadow: 'var(--workspace-shadow-sm, 0 1px 2px rgba(20,25,21,0.04))',
        overflow: 'hidden',
      },
    },
    muiTableHeadCellProps: {
      sx: {
        fontSize: '0.74rem',
        fontWeight: 750,
        textTransform: 'uppercase',
        letterSpacing: '.06em',
        color: 'var(--workspace-muted, #575e56)',
        backgroundColor: 'var(--workspace-paper, #f6f4ef)',
        borderBottom: '1px solid var(--workspace-border, #e4dfd3)',
      },
    },
    muiTableBodyRowProps: {
      sx: {
        transition: 'background-color 0.14s ease',
        '&:hover td': {
          backgroundColor: 'var(--workspace-gold-soft, #fbf4e1)',
        },
      },
    },
    muiTableBodyCellProps: {
      sx: {
        fontSize: '0.87rem',
        color: 'var(--workspace-ink, #141915)',
        borderBottom: '1px solid var(--workspace-border, #e4dfd3)',
      },
    },
    muiTopToolbarProps: {
      sx: {
        backgroundColor: 'var(--workspace-surface, #ffffff)',
      },
    },
  });

  return <MaterialReactTable table={table} />;
}
