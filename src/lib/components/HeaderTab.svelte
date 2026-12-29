<script lang="ts">
    import {page} from "$app/state";
    import {slide} from "svelte/transition";
    import Spinner from "$lib/components/Spinner.svelte";
    import HeaderTabHelper from "./HeaderTab.helper.svelte";
    import {goto} from "$app/navigation";

    type HeaderTabProps = {
        href?: string,
        activeUrl?: string | string[],
        name: string,
        isDropdown?: boolean,
        elements?: {name: string, url: string}[],
        class?: string,
        showOnAuth?: boolean,
        custom?: boolean
    };

    let {
        href,
        activeUrl,
        name,
        isDropdown,
        elements,
        class: className,
        showOnAuth,
        custom
    }: HeaderTabProps = $props();
    let url = $derived(page.url.pathname);

    const matchesActive = (currentUrl: string) => {
        if (href && (href === "/" ? currentUrl === "/" : currentUrl?.includes(href))) return true;
        if (Array.isArray(activeUrl)) return activeUrl.some((u) => currentUrl?.includes(u));
        return Boolean(activeUrl && currentUrl?.includes(activeUrl));
    };

    let dropdownActive = $state(false)

    const hlpr = u => {
        if (href === "/") {
            return u === href;
        }
        return true;
    }

    let resolving = $state(false);
    let got = $state(false);

    $effect(() => {
        if (page.url) {
            dropdownActive = false;
        }
    })

    const handleClick = async () => {
        if (resolving) return;

        resolving = true;
        await goto(href);
        resolving = false;
    };
</script>

<svelte:window onclick={() => (!got && (dropdownActive = false), got = false)} />

<style lang="postcss">
    @reference "tailwindcss";

    .tab {
        @apply py-4 px-5 font-bold text-gray-800 dark:text-gray-300 hover:text-inherit hover:bg-neutral-500/40 active:bg-neutral-400/40 cursor-pointer transition-all;
    }

    .current-tab {
        @apply text-inherit bg-neutral-500/40 border-b-2 font-bold hover:bg-neutral-400/40 active:bg-neutral-300/40 cursor-pointer transition-all;
    }
</style>

{#if isDropdown}
    <div
            class="font-bold text-gray-800 dark:text-gray-300 hover:text-inherit hover:bg-neutral-500/40 active:bg-neutral-400/40 {dropdownActive && '!bg-neutral-400/40 !text-inherit'} cursor-pointer transition-all {matchesActive(url) && 'current-tab'} {!custom && (showOnAuth ? 'auth' : 'noauth')} {className}">
        <button class="block py-4 px-5 uppercase" onclick={e => (got = true, dropdownActive = !dropdownActive)}>{name}</button>
        {#if dropdownActive}
            <span class="absolute flex flex-col bg-gray-200 dark:bg-gray-800 text-left z-49" transition:slide={{axis: 'y'}}>
                {#each elements as {name, url: u}}
                    <HeaderTabHelper {u} {name} condition={((url?.includes(u)) && hlpr(u))}
                                     onLoad={() => null}/>
                {/each}
            </span>
        {/if}
    </div>
{:else}
    <button class="block tab uppercase {(matchesActive(url) && hlpr(url)) && 'current-tab'} {!custom && (showOnAuth ? 'auth' : 'noauth')} {className}"
            onclick={e => handleClick()}>
        <span class="flex flex-row space-x-2">
            {#if resolving}
                <Spinner size={24}/>
            {/if}
            {name}
        </span>
    </button>
{/if}