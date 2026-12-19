import {
  Host,
  ListItem as ComposeListItem,
  Text as ComposeText,
} from '@expo/ui/jetpack-compose';

import { ListSlot, type ListSlotContent } from './ListSlot';

export interface ListItemContentProps {
  title: string;
  description?: string | null;
  descriptionNumberOfLines?: number;
  leading?: ListSlotContent;
  trailing?: ListSlotContent;
  headlineColor: string;
  supportingColor: string;
  iconColor: string;
}

/** The display-only MD3 item List.Item draws */
const ListItemContent = ({
  title,
  description,
  descriptionNumberOfLines,
  leading,
  trailing,
  headlineColor,
  supportingColor,
  iconColor,
}: ListItemContentProps) => (
  <Host matchContents={{ vertical: true }}>
    <ComposeListItem
      colors={{
        // Transparent so the screen background and the Pressable
        // ripple behind the Compose view stay visible.
        containerColor: 'transparent',
        contentColor: headlineColor,
        supportingContentColor: supportingColor,
        leadingContentColor: iconColor,
        trailingContentColor: iconColor,
      }}
    >
      <ComposeListItem.HeadlineContent>
        <ComposeText
          color={headlineColor}
          style={{ typography: 'bodyLarge', letterSpacing: 0 }}
        >
          {title}
        </ComposeText>
      </ComposeListItem.HeadlineContent>
      {description ? (
        <ComposeListItem.SupportingContent>
          <ComposeText
            color={supportingColor}
            maxLines={descriptionNumberOfLines}
            overflow={descriptionNumberOfLines ? 'ellipsis' : undefined}
            style={{ typography: 'bodyMedium', letterSpacing: 0 }}
          >
            {description}
          </ComposeText>
        </ComposeListItem.SupportingContent>
      ) : null}
      {leading ? (
        <ComposeListItem.LeadingContent>
          <ListSlot content={leading} color={iconColor} />
        </ComposeListItem.LeadingContent>
      ) : null}
      {trailing ? (
        <ComposeListItem.TrailingContent>
          <ListSlot content={trailing} color={iconColor} />
        </ComposeListItem.TrailingContent>
      ) : null}
    </ComposeListItem>
  </Host>
);

export default ListItemContent;
