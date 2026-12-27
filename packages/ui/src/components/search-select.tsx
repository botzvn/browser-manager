import * as React from 'react';

import ReactSelect from 'react-select';
import { components } from 'react-select';
import { CheckIcon, ChevronDownIcon } from 'lucide-react';

import { cn } from '../lib/utils';

import type { OptionProps, Props as ReactSelectProps, StylesConfig } from 'react-select';
import type { DropdownIndicatorProps, GroupBase, MultiValueRemoveProps } from 'react-select';

export type SelectOption = {
  color?: string;
  label: string;
  value: string;
};


function CustomDropdownIndicator<
  Option = SelectOption,
  IsMulti extends boolean = false,
  Group extends GroupBase<Option> = GroupBase<Option>,
>(props: DropdownIndicatorProps<Option, IsMulti, Group>) {
  return (
    <components.DropdownIndicator {...props}>
      <ChevronDownIcon className="text-muted-foreground pointer-events-none size-3.5 shrink-0 opacity-70" />
    </components.DropdownIndicator>
  );
}


function CustomMultiValueRemove<
  Option = SelectOption,
  IsMulti extends boolean = false,
  Group extends GroupBase<Option> = GroupBase<Option>,
>(props: MultiValueRemoveProps<Option, IsMulti, Group>) {
  const data = props.data as SelectOption | undefined;
  const selectedCount = Array.isArray(props.selectProps.value) ? props.selectProps.value.length : 0;
  if (data?.value === 'all' || selectedCount <= 1) {
    return null;
  }

  return <components.MultiValueRemove {...props} />;
}


function CustomOption<
  Option = SelectOption,
  IsMulti extends boolean = false,
  Group extends GroupBase<Option> = GroupBase<Option>,
>(props: OptionProps<Option, IsMulti, Group>) {
  return (
    <components.Option {...props}>
      <span className="min-w-0 flex-1 truncate">{props.children}</span>
      <span className="pointer-events-none flex size-3.5 shrink-0 items-center justify-center">
        {props.isSelected && <CheckIcon className="text-primary size-3.5" />}
      </span>
    </components.Option>
  );
}


function resolveCustomClass<T>(
  custom: string | ((state: T) => string | undefined) | undefined,
  state: T,
): string | undefined {
  if (typeof custom === 'function') {
    return custom(state);
  }

  return custom;
}


function getSelectStyles<
  Option = SelectOption,
  IsMulti extends boolean = false,
  Group extends GroupBase<Option> = GroupBase<Option>,
>(): StylesConfig<Option, IsMulti, Group> {
  return {
    clearIndicator: (base) => ({
      ...base,
      color: 'var(--muted-foreground)',
      padding: '0 6px',
      '&:hover': { color: 'var(--destructive)' },
    }),
    control: (base) => ({
      ...base,
      backgroundColor: undefined,
      border: 'none',
      borderRadius: '0.5rem',
      boxShadow: 'none',
      cursor: 'pointer',
      fontSize: '0.75rem',
      height: '2rem',
      minHeight: '2rem',
      transition: 'background-color 0.15s ease',
      '&:hover': {
        border: 'none',
        boxShadow: 'none',
      },
    }),
    dropdownIndicator: (base, state) => ({
      ...base,
      color: state.selectProps.menuIsOpen ? 'var(--foreground)' : 'var(--muted-foreground)',
      cursor: 'pointer',
      padding: '0 8px 0 2px',
      transform: state.selectProps.menuIsOpen ? 'rotate(180deg)' : 'rotate(0deg)',
      transition: 'transform 0.2s ease, color 0.15s ease',
      '&:hover': { color: 'var(--foreground)' },
    }),
    group: (base) => ({
      ...base,
      padding: '2px 0',
    }),
    groupHeading: (base) => ({
      ...base,
      color: 'var(--muted-foreground)',
      fontSize: '0.625rem',
      fontWeight: 600,
      letterSpacing: '0.06em',
      margin: 0,
      padding: '6px 10px 4px',
      textTransform: 'uppercase',
      userSelect: 'none',
    }),
    indicatorSeparator: () => ({ display: 'none' }),
    input: (base) => ({
      ...base,
      color: 'inherit',
      fontSize: '0.75rem',
      margin: 0,
      padding: 0,
    }),
    loadingMessage: (base) => ({
      ...base,
      color: 'var(--muted-foreground)',
      fontSize: '0.75rem',
      padding: '8px 10px',
    }),
    menu: (base) => ({
      ...base,
      backgroundColor: undefined,
      border: 'none',
      borderRadius: '0.75rem',
      boxShadow: undefined,
      marginTop: '6px',
      maxWidth: '20rem',
      minWidth: 'max(100%, 12rem)',
      overflow: 'hidden',
      width: 'max-content',
      zIndex: 9999,
    }),
    menuList: (base) => ({
      ...base,
      display: 'flex',
      flexDirection: 'column',
      gap: '2px',
      maxHeight: '280px',
      overflowY: 'auto',
      padding: 0,
    }),
    menuPortal: (base) => ({
      ...base,
      zIndex: 9999,
    }),
    multiValue: (base, state) => {
      const data = state.data as SelectOption | undefined;
      const selectedCount = Array.isArray(state.selectProps.value) ? state.selectProps.value.length : 0;
      if (data?.value === 'all' || selectedCount <= 1) {
        return {
          ...base,
          alignItems: 'center',
          backgroundColor: 'transparent',
          border: 'none',
          display: 'flex',
          flexShrink: 0,
          margin: 0,
          padding: 0,
        };
      }

      return {
        ...base,
        alignItems: 'center',
        backgroundColor: 'var(--color-primary-10, rgba(52, 141, 254, 0.1))',
        border: 'none',
        borderRadius: '0.375rem',
        display: 'flex',
        flexShrink: 0,
        margin: '1px 2px',
        padding: '0 2px 0 6px',
        transition: 'background-color 0.15s ease',
      };
    },
    multiValueLabel: (base, state) => {
      const data = state.data as SelectOption | undefined;
      const selectedCount = Array.isArray(state.selectProps.value) ? state.selectProps.value.length : 0;
      if (data?.value === 'all' || selectedCount <= 1) {
        return {
          ...base,
          color: 'inherit',
          fontSize: '0.75rem',
          fontWeight: 500,
          padding: 0,
        };
      }

      return {
        ...base,
        color: 'var(--primary)',
        fontSize: '0.75rem',
        fontWeight: 500,
        padding: '1px 2px 1px 0',
      };
    },
    multiValueRemove: (base) => ({
      ...base,
      borderRadius: '0.25rem',
      color: 'var(--muted-foreground)',
      cursor: 'pointer',
      padding: '1px 3px',
      transition: 'background-color 0.15s ease, color 0.15s ease',
      '&:hover': {
        backgroundColor: 'var(--color-destructive-10, rgba(239, 68, 68, 0.1))',
        color: 'var(--destructive)',
      },
    }),
    noOptionsMessage: (base) => ({
      ...base,
      color: 'var(--muted-foreground)',
      fontSize: '0.75rem',
      padding: '10px 12px',
    }),
    option: (base) => ({
      ...base,
      backgroundColor: undefined,
      borderRadius: '0.5rem',
      color: undefined,
      cursor: 'pointer',
      display: 'flex',
      fontSize: '0.75rem',
      padding: '6px 10px',
    }),
    placeholder: (base) => ({
      ...base,
      color: 'var(--muted-foreground)',
      fontSize: '0.75rem',
      margin: 0,
    }),
    singleValue: (base) => ({
      ...base,
      color: 'inherit',
      fontSize: '0.75rem',
      fontWeight: 500,
      margin: 0,
    }),
    valueContainer: (base) => ({
      ...base,
      flexWrap: 'nowrap',
      gap: '6px',
      height: '100%',
      overflow: 'hidden',
      padding: '0 2px 0 10px',
    }),
  };
}


export function SearchSelect<
  Option = SelectOption,
  IsMulti extends boolean = false,
  Group extends GroupBase<Option> = GroupBase<Option>,
>({
  placeholder = 'Search...',
  noOptionsMessage,
  filterOption,
  hideSelectedOptions = false,
  components: customComponents,
  classNames: customClassNames,
  styles: customStyles,
  ...props
}: ReactSelectProps<Option, IsMulti, Group>) {
  const defaultStyles = React.useMemo(() => getSelectStyles<Option, IsMulti, Group>(), []);

  return (
    <ReactSelect<Option, IsMulti, Group>
      classNames={{
        ...customClassNames,
        control: (state) =>
          cn(
            'h-8 min-h-8 rounded-lg border-0 bg-slate-100/80 text-xs text-slate-700 shadow-none outline-none transition-colors cursor-pointer select-none',
            'hover:bg-slate-200/60 focus-visible:bg-slate-200/60 dark:bg-slate-800/70 dark:text-slate-200 dark:hover:bg-slate-800 dark:focus-visible:bg-slate-800',
            (state.isFocused || state.menuIsOpen) && 'bg-slate-200/60 dark:bg-slate-800',
            resolveCustomClass(customClassNames?.control, state),
          ),
        dropdownIndicator: (state) =>
          cn(
            'p-0 text-slate-400 transition-transform duration-200 hover:text-slate-600 dark:text-slate-400 dark:hover:text-slate-200',
            state.selectProps.menuIsOpen && 'rotate-180 text-slate-600 dark:text-slate-200',
            resolveCustomClass(customClassNames?.dropdownIndicator, state),
          ),
        indicatorsContainer: (state) =>
          cn('h-8 flex items-center pr-2 pl-0', resolveCustomClass(customClassNames?.indicatorsContainer, state)),
        input: (state) =>
          cn('text-xs text-slate-700 dark:text-slate-200 m-0 p-0', resolveCustomClass(customClassNames?.input, state)),
        menu: (state) =>
          cn(
            'mt-1.5 min-w-[max(100%,12rem)] max-w-xs rounded-xl border-0 bg-white/95 p-1.5 shadow-dropdown backdrop-blur-xl dark:bg-slate-900/95',
            resolveCustomClass(customClassNames?.menu, state),
          ),
        menuList: (state) =>
          cn(
            'flex flex-col gap-0.5 p-0 max-h-[280px] overflow-y-auto custom-scrollbar',
            resolveCustomClass(customClassNames?.menuList, state),
          ),
        option: (state) =>
          cn(
            'relative flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors select-none',
            state.isSelected
              ? 'bg-primary/10 text-primary font-semibold dark:bg-primary/20 dark:text-primary'
              : 'text-slate-700 hover:bg-slate-100/80 hover:text-slate-900 dark:text-slate-200 dark:hover:bg-slate-800/80 dark:hover:text-slate-100',
            state.isFocused &&
              (state.isSelected
                ? 'bg-primary/15 dark:bg-primary/25'
                : 'bg-slate-100/80 text-slate-900 dark:bg-slate-800/80 dark:text-slate-100'),
            resolveCustomClass(customClassNames?.option, state),
          ),
        placeholder: (state) =>
          cn('text-xs text-slate-400 m-0', resolveCustomClass(customClassNames?.placeholder, state)),
        singleValue: (state) =>
          cn(
            'text-xs font-medium text-slate-700 dark:text-slate-200 m-0',
            resolveCustomClass(customClassNames?.singleValue, state),
          ),
        valueContainer: (state) =>
          cn(
            'h-8 px-2.5 py-0 gap-1.5 flex flex-nowrap items-center overflow-hidden',
            resolveCustomClass(customClassNames?.valueContainer, state),
          ),
      }}
      components={{
        DropdownIndicator: CustomDropdownIndicator,
        MultiValueRemove: CustomMultiValueRemove,
        Option: CustomOption,
        ...customComponents,
      }}
      filterOption={
        filterOption !== undefined
          ? filterOption
          : (option, rawInput) => {
              if (!rawInput) return true;

              const words = rawInput.toLowerCase().split(/\s+/).filter(Boolean);
              const label = String(option.label || '').toLowerCase();
              const value = String(option.value || '').toLowerCase();
              return words.every((word) => label.includes(word) || value.includes(word));
            }
      }
      hideSelectedOptions={hideSelectedOptions}
      menuPortalTarget={document.body}
      menuPosition="fixed"
      noOptionsMessage={noOptionsMessage ?? (() => 'No results found')}
      placeholder={placeholder}
      styles={{
        ...defaultStyles,
        ...customStyles,
      }}
      {...props}
    />
  );
}
