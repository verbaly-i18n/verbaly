<script setup lang="ts">
// a page with a field Nuxt reads at runtime is asked for twice, and both have to be translated
definePageMeta({ title: 'Home' });
const t = useT();
const locale = useLocale();
const name = 'Ada';
const count = 2;
const total = 1234.5;
const days = -1;
const { path } = useRoute();
</script>

<template>
  <main>
    <h1>{{ t`Welcome back` }}</h1>
    <p>{{ t`Hello ${name}` }}</p>
    <p>{{ t`You have {${count} | one: # message | other: # messages}` }}</p>
    <p>{{ t`Total: {${total}:currency/EUR}` }}</p>
    <p>{{ t`Updated {${days}:relative/day}` }}</p>
    <p>{{ t('guests', { count: 3 }) }}</p>
    <p><Trans id="agree" :links="{ terms: '/terms' }" /></p>
    <button data-switch @click="locale = 'es'">es</button>
    <NuxtLink data-link="en" :to="localePath('en', { path })">en</NuxtLink>
    <NuxtLink data-link="es" :to="localePath('es', { path })">es</NuxtLink>
  </main>
</template>
